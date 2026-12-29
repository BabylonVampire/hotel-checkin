import { Controller, Injectable, OnApplicationBootstrap, Post } from '@nestjs/common';
import { addDays, RoomStatus } from '../../shared/domain';
import { hashPassword, Roles } from './access/access';
import { Bookings } from './bookings/bookings';
import { Db } from './common/db';
import { Events } from './common/events';
import { day, today } from './common/util';
import { Payments } from './payments/payments';
import { Rooms } from './rooms/rooms';
import { Ledger } from './stays/ledger';

// Демо-данные. Все люди вымышлены, номера паспортов ненастоящие.

const CATEGORIES: [string, number][] = [['Стандарт', 5000], ['Полулюкс', 8000], ['Люкс', 15000]];
// Проверенных «Стандартов» меньше, чем заездов (сценарий E), готовых «Полулюксов» нет (альтернатива A1)
const ROOMS: Record<string, [string, RoomStatus][]> = {
  Стандарт: [['401', 'occupied'], ['402', 'occupied'], ['403', 'dirty'], ['404', 'dirty'], ['405', 'cleaning'], ['406', 'clean'], ['407', 'clean'], ['408', 'verified'], ['409', 'out_of_order'], ['410', 'verified'], ['411', 'dirty'], ['412', 'verified']],
  Полулюкс: [['501', 'occupied'], ['502', 'dirty'], ['503', 'cleaning'], ['504', 'clean'], ['505', 'dirty']],
  Люкс: [['601', 'verified'], ['602', 'verified'], ['603', 'dirty']],
};
const PATH: RoomStatus[] = ['cleaning', 'clean', 'verified', 'occupied'];
const LIVING: [string, string, string, number][] = [['401', 'Кравцов', 'Денис', 0], ['402', 'Полякова', 'Нина', 1], ['501', 'Жуков', 'Егор', 2]];
const USERS = [
  ['admin', 'Анна Р.', 'reception'], ['maid', 'Мария К.', 'housekeeper'], ['senior', 'Ольга Т.', 'supervisor'], ['manager', 'Игорь С.', 'manager'],
] as const;

@Injectable()
export class Demo implements OnApplicationBootstrap {
  constructor(private db: Db, private rooms: Rooms, private ledger: Ledger, private payments: Payments, private bookings: Bookings) {}

  async onApplicationBootstrap() {
    if (!(await this.db.hotel.count())) await this.fill();
    await this.bookings.import(); // брони на сегодня есть при каждом запуске
  }

  async reset() {
    // Сотрудники и открытые сессии остаются
    await this.db.$executeRaw`TRUNCATE "Posting", "Stay", "Guest", "RegistrationCard", "PaymentOperation", "KeyCard", "ExportBatch", "Booking", "Room", "Category", "AccessLog" RESTART IDENTITY`;
    await this.fill();
    await this.bookings.import();
  }

  private fill() {
    return this.db.tx(async (tx) => {
      const hotel = (await tx.hotel.findFirst()) ?? (await tx.hotel.create({ data: { name: 'Отель «Демо»' } }));
      if (!(await tx.user.count())) {
        await tx.user.createMany({ data: USERS.map(([login, name, role]) => ({ hotelId: hotel.id, login, name, role, password: hashPassword('demo') })) });
      }
      const user = async (login: string) => (await tx.user.findUniqueOrThrow({ where: { login } })).id;
      const admin = await user('admin'); const maid = await user('maid'); const senior = await user('senior');
      const yesterday = addDays(today(), -1);
      const morning = new Date(`${yesterday}T09:00:00`);
      for (const [i, [name, price]] of CATEGORIES.entries()) {
        const c = await tx.category.create({ data: { name, price, rank: i + 1 } });
        for (const [number, status] of ROOMS[name]) {
          const room = await tx.room.create({ data: { hotelId: hotel.id, number, categoryId: c.id, changedAt: morning } });
          await this.ledger.post(tx, { resource: 'rooms', kind: 'Ввод номера в фонд', credit: null, debit: ['Грязные', name, number], qty: 1, source: `room:${room.id}`, occurredAt: morning });
          if (status === 'out_of_order') await this.rooms.move(tx, room.id, status, { userId: maid, note: 'Не работает душ', analytic: 'Не работает душ' });
          const steps = PATH.slice(0, PATH.indexOf(status) + 1).filter((s) => s !== 'occupied');
          for (const s of steps) {
            await this.rooms.move(tx, room.id, s, { userId: s === 'verified' ? senior : maid, ...(s === 'cleaning' ? { note: 'Мария К.', analytic: 'Мария К.' } : {}) });
          }
          const guest = LIVING.find((l) => l[0] === number);
          if (guest) {
            const count = 1 + guest[3]; // заехали вчера: один выезжает сегодня
            const stay = await tx.stay.create({
              data: {
                categoryId: c.id, roomId: room.id, from: day(yesterday), to: day(addDays(yesterday, count)), total: price * count, status: 'checked_in',
                createdAt: new Date(`${yesterday}T14:20:00`), checkedInAt: new Date(`${yesterday}T14:24:00`),
                guests: { create: { isMain: true, lastName: guest[1], firstName: guest[2], birthDate: day('1985-05-15'), citizenship: 'Россия', docSeries: '0000', docNumber: `100${number}`, scanned: true, card: { create: { signedAt: new Date(`${yesterday}T14:22:00`) } } } },
                keys: { create: { roomId: room.id, code: `DEMO${number}`, validUntil: new Date(`${addDays(yesterday, count)}T12:00:00`) } },
              },
            });
            await this.payments.charge(tx, stay.id, admin, price * count);
            const op = await tx.paymentOperation.create({ data: { stayId: stay.id, userId: admin, type: 'hold', amount: 3000, status: 'success', receipt: `Ч-ДЕМО${number}` } });
            await this.ledger.post(tx, { resource: 'money', kind: 'Блокировка депозита', credit: null, debit: ['Депозит заблокирован', `stay:${stay.id}`], qty: 3000, source: `payment:${op.id}`, userId: admin });
            await this.rooms.move(tx, room.id, 'occupied', { userId: admin, source: `stay:${stay.id}` });
          }
        }
      }
      // Вчерашняя бронь без гостя: система сама отметит неявку
      const standard = await tx.category.findUniqueOrThrow({ where: { name: 'Стандарт' } });
      await tx.booking.create({
        data: { hotelId: hotel.id, number: `${yesterday.replace(/-/g, '')}-1`, lastName: 'Рябов', firstName: 'Семён', phone: '+7 900 000-00-09', categoryId: standard.id, from: day(yesterday), to: day(today()), total: 5000 },
      });
    });
  }
}

@Controller('api/demo')
@Roles('manager')
export class DemoController {
  constructor(private demo: Demo, private events: Events) {}
  @Post('reset')
  async reset() {
    await this.demo.reset();
    for (const t of ['rooms', 'stays', 'bookings'] as const) this.events.changed(t);
    return { ok: true };
  }
}
