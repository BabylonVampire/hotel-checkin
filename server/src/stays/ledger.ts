import { BadRequestException, Controller, Get, Injectable, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MONEY, ROOM_ACCOUNT } from '../../../shared/domain';
import { AuthRequest, Roles } from '../access/access';
import { Db, Tx } from '../common/db';
import { read, today } from '../common/util';

/** Аналитический счёт: синтетический счёт и значения аналитик по порядку. null – внешний мир. */
export type Account = [name: string, ...analytics: string[]] | null;

export interface PostingInput {
  resource: 'rooms' | 'money';
  kind: string;
  credit: Account;
  debit: Account;
  qty: number;
  source: string;
  userId?: number;
  occurredAt?: Date;
}

/** Здесь остаток может быть отрицательным (красное сальдо): отель должен гостю или возвратов за смену больше, чем оплат. */
const RED_ALLOWED: string[] = [MONEY.debt, MONEY.paid];

/**
 * Учётное ядро (часть 12). Знает только счета и проводки, про проживания и номера не знает.
 * Остатки нигде не хранятся: их всегда можно вычислить по проводкам.
 */
@Injectable()
export class Ledger {
  constructor(private db: Db) {}

  async post(tx: Tx, p: PostingInput) {
    if (!Number.isInteger(p.qty) || p.qty <= 0) throw new Error(`Проводка «${p.kind}»: количество ${p.qty}`);
    if (p.credit && !RED_ALLOWED.includes(p.credit[0]) && (await this.balance(tx, p.resource, p.credit)) < p.qty) {
      throw new BadRequestException(`Проводка «${p.kind}» невозможна: на счёте «${p.credit.join(': ')}» не хватает остатка`);
    }
    const [credit, ...creditAn] = p.credit ?? [null];
    const [debit, ...debitAn] = p.debit ?? [null];
    await tx.posting.create({
      data: {
        resource: p.resource, kind: p.kind, credit, creditAn, debit, debitAn, qty: p.qty,
        occurredAt: p.occurredAt ?? new Date(), source: p.source, userId: p.userId,
      },
    });
  }

  /** Остаток счёта. Если аналитик меньше, чем у счёта, складывает все подходящие счета. */
  async balance(tx: Tx, resource: string, [name, ...an]: [string, ...string[]]): Promise<number> {
    const n = an.length;
    const [row] = await tx.$queryRaw<{ sum: number }[]>`
      SELECT COALESCE(SUM(CASE WHEN "debit" = ${name} AND "debitAn"[1:${n}::int] = ${an}::text[] THEN "qty" ELSE 0 END), 0)::int
           - COALESCE(SUM(CASE WHEN "credit" = ${name} AND "creditAn"[1:${n}::int] = ${an}::text[] THEN "qty" ELSE 0 END), 0)::int AS sum
      FROM "Posting" WHERE "resource" = ${resource} AND ("debit" = ${name} OR "credit" = ${name})`;
    return row.sum;
  }

  /** Ненулевые остатки всех счетов ресурса. depth – сколько аналитик показывать, остальные складываются. */
  balances(resource: string, depth: number, tx: Tx = this.db) {
    return tx.$queryRaw<{ account: string; an: string[]; qty: number }[]>`
      SELECT account, an, SUM(qty)::int AS qty FROM (
        SELECT "debit" AS account, "debitAn"[1:${depth}::int] AS an, "qty" AS qty FROM "Posting" WHERE "resource" = ${resource} AND "debit" IS NOT NULL
        UNION ALL
        SELECT "credit", "creditAn"[1:${depth}::int], -"qty" FROM "Posting" WHERE "resource" = ${resource} AND "credit" IS NOT NULL
      ) t GROUP BY account, an HAVING SUM(qty) <> 0 ORDER BY account, an`;
  }

  /** Входящий остаток + дебет – кредит = исходящий остаток. */
  async turnover(resource: string, from: string, to: string) {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return this.db.$queryRaw<{ account: string; opening: number; debit: number; credit: number; closing: number }[]>`
      WITH e AS (
        SELECT "debit" AS account, "qty" AS d, 0 AS c, (("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date AS at FROM "Posting" WHERE "resource" = ${resource}
        UNION ALL
        SELECT "credit", 0, "qty", (("occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date FROM "Posting" WHERE "resource" = ${resource}
      )
      SELECT COALESCE(account, 'Внешний мир') AS account,
        COALESCE(SUM(d - c) FILTER (WHERE at < ${from}::date), 0)::int AS opening,
        COALESCE(SUM(d) FILTER (WHERE at BETWEEN ${from}::date AND ${to}::date), 0)::int AS debit,
        COALESCE(SUM(c) FILTER (WHERE at BETWEEN ${from}::date AND ${to}::date), 0)::int AS credit,
        COALESCE(SUM(d - c) FILTER (WHERE at <= ${to}::date), 0)::int AS closing
      FROM e GROUP BY account ORDER BY account = 'Внешний мир', account`;
  }

  /** Сверка: счёт каждого номера в учёте совпадает с его статусом, ни один номер не потерян. */
  async check() {
    const rooms = await this.db.room.findMany({ include: { category: true } });
    const byRoom = new Map((await this.balances('rooms', 2)).map((b) => [b.an[1], b]));
    const wrong = rooms.filter((r) => {
      const b = byRoom.get(r.number);
      return !b || b.qty !== 1 || b.account !== ROOM_ACCOUNT[r.status] || b.an[0] !== r.category.name;
    }).map((r) => r.number);
    return { rooms: rooms.length, inLedger: [...byRoom.values()].reduce((s, b) => s + b.qty, 0), wrong };
  }
}

@Controller('api/ledger')
@Roles('manager')
export class LedgerController {
  constructor(private ledger: Ledger, private db: Db) {}

  @Get()
  async summary(@Query() q: Record<string, string>) {
    const from = read.date(q.from ?? today(), 'С'); const to = read.date(q.to ?? today(), 'По');
    const [rooms, money, check] = await Promise.all([
      this.ledger.turnover('rooms', from, to), this.ledger.turnover('money', from, to), this.ledger.check(),
    ]);
    return { rooms, money, check };
  }

  /** Почему остаток такой: последние проводки по счёту. */
  @Get('postings')
  postings(@Query() q: Record<string, string>) {
    const account = read.text(q.account, 'Счёт', 50);
    const category = read.optional(q.category, 'Категория', 50);
    const side = (name: 'debit' | 'credit', an: 'debitAn' | 'creditAn'): Prisma.PostingWhereInput =>
      ({ [name]: account, ...(category ? { [an]: { has: category } } : {}) });
    return this.db.posting.findMany({
      where: { OR: [side('debit', 'debitAn'), side('credit', 'creditAn')] },
      include: { user: { select: { name: true } } }, orderBy: { id: 'desc' }, take: 100,
    });
  }

  /** Смена закрыта: оплаты уходят в бухгалтерию. */
  @Post('close-shift')
  closeShift(@Req() req: AuthRequest) {
    return this.db.tx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(12)`; // две кнопки «Передать» не удвоят сумму
      const rest = (await this.ledger.balances('money', 2, tx)).filter((b) => b.account === MONEY.paid);
      for (const b of rest) {
        const account: Account = [b.account, ...b.an];
        await this.ledger.post(tx, {
          resource: 'money', kind: 'Передача в бухгалтерию', qty: Math.abs(b.qty), source: `shift:${today()}`, userId: req.user.id,
          credit: b.qty > 0 ? account : null, debit: b.qty > 0 ? null : account,
        });
      }
      return { total: rest.reduce((s, b) => s + b.qty, 0) };
    });
  }
}
