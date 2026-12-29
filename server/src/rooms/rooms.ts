import { Body, Controller, ForbiddenException, Get, Injectable, Param, ParseIntPipe, Post, Req } from '@nestjs/common';
import { addDays, findTransition, ROOM_ACCOUNT, ROOM_STATUS, RoomStatus } from '../../../shared/domain';
import { AuthRequest, Roles } from '../access/access';
import { Db, lockRoom, Tx } from '../common/db';
import { Events } from '../common/events';
import { day, Dto, iso, read, reject } from '../common/util';
import { Account, Ledger } from '../stays/ledger';

// Блок «Номерной фонд»: категории, номера и их статусы.

@Injectable()
export class Rooms {
  constructor(private db: Db, private ledger: Ledger) {}

  /** Единственный способ сменить статус. Вместе со статусом в той же транзакции создаётся проводка. */
  async move(tx: Tx, roomId: number, to: RoomStatus, opt: { userId?: number; note?: string | null; analytic?: string; source?: string; occurredAt?: Date } = {}) {
    await lockRoom(tx, roomId);
    const room = await tx.room.findUniqueOrThrow({ where: { id: roomId }, include: { category: true } });
    const t = findTransition(room.status, to);
    if (!t) reject(`Номер ${room.number} «${ROOM_STATUS[room.status]}»: перевести в «${ROOM_STATUS[to]}» нельзя`);
    if (opt.occurredAt && (opt.occurredAt > new Date() || opt.occurredAt < room.changedAt)) {
      reject('Время события должно быть между прошлой отметкой и текущим моментом');
    }
    const last = await tx.posting.findFirst({
      where: { resource: 'rooms', debitAn: { has: room.number } }, orderBy: { id: 'desc' },
    });
    if (last?.debit !== ROOM_ACCOUNT[room.status]) throw new Error(`Учёт номера ${room.number} разошёлся со статусом`);
    const debit: Account = [ROOM_ACCOUNT[to], room.category.name, room.number, ...(opt.analytic ? [opt.analytic] : [])];
    await this.ledger.post(tx, {
      resource: 'rooms', kind: t!.posting, credit: [last.debit, ...last.debitAn], debit, qty: 1,
      source: opt.source ?? `room:${room.id}`, userId: opt.userId, occurredAt: opt.occurredAt,
    });
    return tx.room.update({ where: { id: roomId }, data: { status: to, note: opt.note ?? null, changedAt: opt.occurredAt ?? new Date() } });
  }

  /** Сколько номеров категории ещё можно пообещать на эти ночи: всего минус проживания минус брони. */
  async free(tx: Tx, categoryId: number, from: string, to: string, exceptStay?: number): Promise<number> {
    const overlap = { from: { lt: day(to) }, to: { gt: day(from) } };
    const [total, stays, bookings] = await Promise.all([
      tx.room.count({ where: { categoryId, status: { not: 'out_of_order' } } }),
      tx.stay.findMany({
        where: { status: { in: ['draft', 'checked_in'] }, ...overlap, id: exceptStay ? { not: exceptStay } : undefined, OR: [{ room: { categoryId } }, { roomId: null, categoryId }] },
        select: { from: true, to: true },
      }),
      tx.booking.findMany({
        where: { status: 'confirmed', categoryId, ...overlap, stays: { none: { status: { in: ['draft', 'checked_in'] } } } }, select: { from: true, to: true },
      }),
    ]);
    let min = total;
    for (let d = from; d < to; d = addDays(d, 1)) {
      min = Math.min(min, total - [...stays, ...bookings].filter((x) => iso(x.from) <= d && iso(x.to) > d).length);
    }
    return min;
  }
}

@Controller('api')
export class RoomsController {
  constructor(private db: Db, private rooms: Rooms, private events: Events) {}

  @Get('categories')
  categories() { return this.db.category.findMany({ orderBy: { rank: 'asc' } }); }

  @Get('rooms')
  list() {
    return this.db.room.findMany({ orderBy: { number: 'asc' }, select: { id: true, number: true, status: true, note: true, changedAt: true, category: { select: { name: true } } } });
  }

  @Post('rooms/:id/status') @Roles('housekeeper', 'supervisor', 'reception')
  async change(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto, @Req() req: AuthRequest) {
    const to = read.text(dto.status, 'Статус', 20) as RoomStatus;
    if (!(to in ROOM_STATUS)) reject('Неизвестный статус');
    const reason = to === 'out_of_order' ? read.text(dto.reason, 'Причина', 100) : null;
    const occurredAt = dto.occurredAt == null ? undefined : new Date(read.text(dto.occurredAt, 'Время', 40));
    if (occurredAt && Number.isNaN(occurredAt.getTime())) reject('Некорректное время');
    await this.db.tx(async (tx) => {
      await lockRoom(tx, id);
      const { status } = await tx.room.findUniqueOrThrow({ where: { id } });
      const t = findTransition(status, to);
      if (t && !t.roles.includes(req.user.role)) {
        throw new ForbiddenException(t.roles.length ? `Перевести в «${ROOM_STATUS[to]}» может другая роль` : 'Этот статус меняется только при заселении и выселении');
      }
      if (status === 'out_of_order' && (await tx.stay.count({ where: { roomId: id, status: 'checked_in' } }))) {
        reject('В номере ещё числится гость. Сначала оформите выезд');
      }
      const who = to === 'cleaning' ? req.user.name : undefined;
      await this.rooms.move(tx, id, to, { userId: req.user.id, note: reason ?? who, analytic: reason ?? who, occurredAt });
    });
    this.events.changed('rooms');
    return { ok: true };
  }
}
