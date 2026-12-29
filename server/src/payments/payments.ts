import { Injectable, OnModuleInit } from '@nestjs/common';
import { PaymentType } from '@prisma/client';
import { MONEY } from '../../../shared/domain';
import { Db, lockStay, Tx } from '../common/db';
import { reject } from '../common/util';
import { Devices } from '../devices/devices';
import { Account, Ledger } from '../stays/ledger';

// Блок «Оплата и депозит»: команды терминалу и проводки по его ответам.

export interface Money { charged: boolean; debt: number; deposit: number; paid: number }
const acc = (name: string, stayId: number): [string, string] => [name, `stay:${stayId}`];

@Injectable()
export class Payments implements OnModuleInit {
  constructor(private db: Db, private ledger: Ledger, private devices: Devices) {}

  /** Сервер остановился, пока терминал отвечал: результат неизвестен, сотрудник сверяет его с чеком. */
  async onModuleInit() {
    await this.db.paymentOperation.updateMany({ where: { status: 'pending' }, data: { status: 'declined', receipt: 'Прервано. Сверьте с терминалом' } });
  }

  async money(tx: Tx, stayId: number): Promise<Money> {
    const debt = await this.ledger.balance(tx, 'money', acc(MONEY.debt, stayId));
    const deposit = await this.ledger.balance(tx, 'money', acc(MONEY.deposit, stayId));
    const ops = await tx.paymentOperation.findMany({ where: { stayId, status: 'success' } });
    const sum = (...types: PaymentType[]) => ops.filter((o) => types.includes(o.type)).reduce((s, o) => s + o.amount, 0);
    const charged = (await tx.posting.count({ where: { source: `stay:${stayId}`, kind: 'Начисление' } })) > 0;
    return { charged, debt, deposit, paid: sum('pay', 'capture') - sum('refund') };
  }

  private entry(tx: Tx, stayId: number, userId: number, kind: string, credit: Account, debit: Account, qty: number, source = `stay:${stayId}`) {
    return this.ledger.post(tx, { resource: 'money', kind, credit, debit, qty, source, userId });
  }
  charge(tx: Tx, stayId: number, userId: number, amount: number) {
    return this.entry(tx, stayId, userId, 'Начисление', null, acc(MONEY.debt, stayId), amount);
  }
  uncharge(tx: Tx, stayId: number, userId: number, amount: number) {
    return this.entry(tx, stayId, userId, 'Уменьшение начисления', acc(MONEY.debt, stayId), null, amount);
  }

  /**
   * Операция идёт в три шага: записали намерение, спросили терминал, провели ответ.
   * Пока ответа нет, вторая операция по этому проживанию не начнётся: двойной клик не спишет деньги дважды.
   */
  async run(stayId: number, userId: number, type: PaymentType, amountOf: (m: Money, total: number) => number) {
    const op = await this.db.tx(async (tx) => {
      await lockStay(tx, stayId);
      const stay = await tx.stay.findUniqueOrThrow({ where: { id: stayId } });
      if (stay.status !== 'draft' && stay.status !== 'checked_in') reject('Проживание уже завершено');
      if (await tx.paymentOperation.count({ where: { stayId, status: 'pending' } })) reject('Терминал ещё обрабатывает прошлую операцию');
      const amount = amountOf(await this.money(tx, stayId), stay.total);
      return tx.paymentOperation.create({ data: { stayId, userId, type, amount } });
    });
    try {
      const { receipt } = await this.devices.terminal(type, op.amount);
      await this.db.tx(async (tx) => {
        await lockStay(tx, stayId);
        const m = await this.money(tx, stayId);
        if (!m.charged) await this.charge(tx, stayId, userId, (await tx.stay.findUniqueOrThrow({ where: { id: stayId } })).total);
        await tx.paymentOperation.update({ where: { id: op.id }, data: { status: 'success', receipt } });
        const debt = acc(MONEY.debt, stayId); const paid = acc(MONEY.paid, stayId); const deposit = acc(MONEY.deposit, stayId);
        const post = (kind: string, credit: Account, debit: Account, qty: number) => this.entry(tx, stayId, userId, kind, credit, debit, qty, `payment:${op.id}`);
        if (type === 'pay' || type === 'capture') await post('Оплата', debt, paid, op.amount);
        if (type === 'refund') await post('Возврат', paid, debt, op.amount);
        if (type === 'hold') await post('Блокировка депозита', null, deposit, op.amount);
        // При удержании терминал снимает блокировку со всего депозита (часть 12)
        if (type === 'release' || type === 'capture') await post('Снятие блокировки', deposit, null, m.deposit);
      });
    } catch (e) {
      await this.db.paymentOperation.updateMany({ where: { id: op.id, status: 'pending' }, data: { status: 'declined', receipt: (e as Error).message.slice(0, 200) } });
      throw e;
    }
  }

  pay(stayId: number, userId: number) {
    return this.run(stayId, userId, 'pay', (m, total) => {
      const due = m.charged ? m.debt : total;
      return due > 0 ? due : reject('Проживание уже оплачено');
    });
  }
  hold(stayId: number, userId: number, amount: number) {
    return this.run(stayId, userId, 'hold', (m) => (m.deposit ? reject('Депозит уже заблокирован') : amount));
  }
  release(stayId: number, userId: number) { return this.run(stayId, userId, 'release', (m) => m.deposit || reject('Депозита нет')); }
  capture(stayId: number, userId: number) {
    return this.run(stayId, userId, 'capture', (m) => (m.debt > 0 && m.deposit > 0 ? Math.min(m.debt, m.deposit) : reject('Удерживать нечего')));
  }
  refund(stayId: number, userId: number, amountOf: (m: Money) => number) {
    return this.run(stayId, userId, 'refund', (m) => {
      const amount = amountOf(m);
      return amount > 0 && amount <= m.paid ? amount : reject('Возвращать нечего');
    });
  }
}
