import { Body, Controller, Delete, Get, Injectable, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addDays, Conditions, missing, nights } from '../../../shared/domain';
import { AuthRequest, Roles } from '../access/access';
import { Db, lockBooking, lockRoom, lockStay, Tx } from '../common/db';
import { Events } from '../common/events';
import { day, Dto, iso, read, reject, today } from '../common/util';
import { Documents } from '../documents/documents';
import { Keys } from '../keys/keys';
import { Money, Payments } from '../payments/payments';
import { Rooms } from '../rooms/rooms';

// Блок «Проживания»: заселение, проверка условий, счёт проживания, выселение (часть 8, уровень 3).
// Экран администратора только отправляет сюда команды. Киоск потом сможет отправлять те же.

const FULL = {
  guests: { include: { card: true }, orderBy: { id: 'asc' } }, room: { include: { category: true } }, category: true, booking: true,
  payments: { orderBy: { id: 'asc' } }, keys: { orderBy: { id: 'asc' } },
} satisfies Prisma.StayInclude;
type FullStay = Prisma.StayGetPayload<{ include: typeof FULL }>;
const mask = (s: string) => '•'.repeat(Math.max(s.length - 3, 0)) + s.slice(-3);

function conditions(s: FullStay, m: Money): Conditions {
  return {
    documents: s.guests.some((g) => g.isMain),
    cards: s.guests.length > 0 && s.guests.every((g) => g.card?.signedAt),
    room: s.room?.status === 'verified',
    guarantee: m.charged && (m.debt <= 0 || m.deposit > 0),
  };
}

@Injectable()
export class Stays {
  constructor(private db: Db, private rooms: Rooms, private payments: Payments, private keys: Keys, private events: Events) {}

  private load(tx: Tx, id: number) { return tx.stay.findUniqueOrThrow({ where: { id }, include: FULL }); }
  private async locked(tx: Tx, id: number, status: 'draft' | 'checked_in') {
    await lockStay(tx, id);
    const stay = await this.load(tx, id);
    if (stay.status !== status) reject(status === 'draft' ? 'Проживание уже оформлено или отменено' : 'Гость не заселён или уже выехал');
    if (stay.payments.some((p) => p.status === 'pending')) reject('Терминал ещё обрабатывает операцию');
    return stay;
  }
  private changed() { this.events.changed('stays'); this.events.changed('bookings'); }

  /** Проживание для экрана. Номера документов скрыты, целиком они видны только на карте для печати. */
  async view(id: number) {
    const s = await this.load(this.db, id);
    const money = await this.payments.money(this.db, id);
    const c = conditions(s, money);
    return {
      id: s.id, status: s.status, booking: s.booking?.number ?? null, bookingGuest: s.booking ? `${s.booking.lastName} ${s.booking.firstName}` : null,
      category: s.category.name, room: s.room && { id: s.room.id, number: s.room.number, category: s.room.category.name, status: s.room.status },
      from: iso(s.from), to: iso(s.to), nights: nights(iso(s.from), iso(s.to)), total: s.total, payer: s.payer, money, conditions: c, missing: missing(c),
      early: s.status === 'checked_in' && this.earlyEnd(s) < iso(s.to),
      guests: s.guests.map((g) => ({
        id: g.id, isMain: g.isMain, name: [g.lastName, g.firstName, g.middleName].filter(Boolean).join(' '), document: mask(g.docNumber),
        scanned: g.scanned, printed: !!g.card, signed: !!g.card?.signedAt,
      })),
      payments: s.payments.map(({ id, type, amount, status, receipt, createdAt }) => ({ id, type, amount, status, receipt, createdAt })),
      keys: s.keys.map((k) => ({ code: k.code, validUntil: k.validUntil, disabled: !!k.disabledAt })),
    };
  }

  async list(q: string | null) {
    const list = await this.db.stay.findMany({ where: { status: { in: ['draft', 'checked_in'] } }, include: FULL, orderBy: { id: 'desc' } });
    const needle = q?.toLowerCase();
    return list.map((s) => ({
      id: s.id, status: s.status, room: s.room?.number ?? null, category: s.category.name, from: iso(s.from), to: iso(s.to),
      guest: s.guests[0] ? `${s.guests[0].lastName} ${s.guests[0].firstName}` : s.booking ? `${s.booking.lastName} ${s.booking.firstName}` : 'Гость без брони',
    })).filter((s) => !needle || s.room === needle || s.guest.toLowerCase().startsWith(needle));
  }

  /** Сценарий A: начать заселение по брони. Если его уже начали, возвращает то же проживание. */
  async fromBooking(bookingId: number) {
    const id = await this.db.tx(async (tx) => {
      await lockBooking(tx, bookingId);
      const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { stays: { where: { status: 'draft' } } } });
      if (b.stays[0]) return b.stays[0].id;
      if (b.status !== 'confirmed') reject('Бронь уже использована или отменена');
      if (iso(b.from) > today()) reject('Дата заезда ещё не наступила');
      return (await tx.stay.create({ data: { bookingId, categoryId: b.categoryId, from: b.from, to: b.to, total: b.total, payer: b.payer } })).id;
    });
    this.changed();
    return { id };
  }

  /** Номера для выбора: проверенные и никем не занятые. Если таких нет, видно, сколько ещё убирают (A1). */
  async options(categoryId: number, to: string, stayId?: number) {
    const from = today();
    if (to <= from) reject('Выезд должен быть позже сегодняшнего дня');
    const wanted = await this.db.category.findUniqueOrThrow({ where: { id: categoryId } });
    const categories = await this.db.category.findMany({ where: { rank: { gte: wanted.rank } }, orderBy: { rank: 'asc' }, include: { rooms: { orderBy: { number: 'asc' } } } });
    const held = new Set((await this.db.stay.findMany({ where: { status: { in: ['draft', 'checked_in'] }, roomId: { not: null }, id: stayId ? { not: stayId } : undefined } })).map((s) => s.roomId));
    return Promise.all(categories.map(async (c) => {
      const free = await this.rooms.free(this.db, c.id, from, to, stayId);
      const count = (status: string) => c.rooms.filter((r) => r.status === status).length;
      return {
        categoryId: c.id, category: c.name, price: c.price, upgrade: c.id !== categoryId, free,
        rooms: free > 0 ? c.rooms.filter((r) => r.status === 'verified' && !held.has(r.id)).map((r) => ({ id: r.id, number: r.number })) : [],
        clean: count('clean'), cleaning: count('cleaning'), dirty: count('dirty'),
      };
    }));
  }

  async optionsFor(id: number) {
    const s = await this.db.stay.findUniqueOrThrow({ where: { id } });
    return this.options(s.categoryId, iso(s.to), id);
  }

  private async checkRoom(tx: Tx, roomId: number, categoryId: number, to: string, stayId?: number) {
    await lockRoom(tx, roomId);
    const room = await tx.room.findUniqueOrThrow({ where: { id: roomId }, include: { category: true } });
    const wanted = await tx.category.findUniqueOrThrow({ where: { id: categoryId } });
    if (room.status !== 'verified') reject(`Номер ${room.number} не проверен, заселять в него нельзя`);
    if (room.category.rank < wanted.rank) reject('Категория номера ниже забронированной');
    // Последние номера категории могут быть обещаны другим броням. Блокировка категории не даёт двум стойкам взять последний.
    await tx.$queryRaw`SELECT "id" FROM "Category" WHERE "id" = ${room.categoryId} FOR UPDATE`;
    if ((await this.rooms.free(tx, room.categoryId, today(), to, stayId)) < 1) reject(`Все номера «${room.category.name}» на эти даты обещаны другим гостям`);
    return room;
  }

  /** Сценарий B: гость без брони. */
  async walkIn(dto: Dto) {
    const categoryId = read.int(dto.categoryId, 'Категория', 1, 1e9); const roomId = read.int(dto.roomId, 'Номер', 1, 1e9);
    const to = read.date(dto.to, 'Выезд'); const from = today();
    const count = nights(from, to);
    if (count < 1 || count > 60) reject('Можно оформить от 1 до 60 ночей');
    const payer = read.optional(dto.payer, 'Плательщик', 100);
    const id = await this.db.tx(async (tx) => {
      const room = await this.checkRoom(tx, roomId, categoryId, to);
      if (room.categoryId !== categoryId) reject('Номер другой категории');
      return (await tx.stay.create({ data: { categoryId, roomId, from: day(from), to: day(to), total: room.category.price * count, payer } })).id;
    });
    this.changed();
    return { id };
  }

  async chooseRoom(id: number, roomId: number) {
    await this.db.tx(async (tx) => {
      const stay = await this.locked(tx, id, 'draft');
      await this.checkRoom(tx, roomId, stay.categoryId, iso(stay.to), id);
      await tx.stay.update({ where: { id }, data: { roomId } });
    });
    this.changed();
  }

  /** Заселить. Все изменения и команда замкам – в одной транзакции: не записался ключ – гость не заселён. */
  async checkIn(id: number, userId: number) {
    await this.db.tx(async (tx) => {
      const stay = await this.locked(tx, id, 'draft');
      if (stay.roomId) await lockRoom(tx, stay.roomId);
      const fresh = await this.load(tx, id);
      const no = missing(conditions(fresh, await this.payments.money(tx, id)));
      if (no.length) reject(`Заселить нельзя. Не выполнено: ${no.join(', ')}`);
      if (iso(stay.to) <= today()) reject('Срок проживания уже закончился');
      await this.rooms.move(tx, stay.roomId!, 'occupied', { userId, source: `stay:${id}` });
      await tx.stay.update({ where: { id }, data: { status: 'checked_in', checkedInAt: new Date() } });
      if (stay.bookingId) await tx.booking.update({ where: { id: stay.bookingId }, data: { status: 'used' } });
      await this.keys.issue(tx, stay, fresh.room!); // последним: если замки не ответят, всё откатится
    });
    this.changed(); this.events.changed('rooms');
  }

  /** Второй ключ, например для сопровождающего. */
  extraKey(id: number) {
    return this.db.tx(async (tx) => {
      const stay = await this.locked(tx, id, 'checked_in');
      await this.keys.issue(tx, stay, stay.room!);
    });
  }

  /** Гость ушёл до выдачи ключа: деньги возвращаем, депозит снимаем, номер освобождаем. */
  async cancel(id: number, userId: number) {
    const m = await this.payments.money(this.db, id);
    await this.db.tx((tx) => this.locked(tx, id, 'draft'));
    if (m.paid > 0) await this.payments.refund(id, userId, (x) => x.paid);
    if (m.deposit > 0) await this.payments.release(id, userId);
    await this.db.tx(async (tx) => {
      await this.locked(tx, id, 'draft');
      const rest = await this.payments.money(tx, id);
      if (rest.paid || rest.deposit) reject('Сначала верните гостю деньги');
      if (rest.debt > 0) await this.payments.uncharge(tx, id, userId, rest.debt);
      await tx.stay.update({ where: { id }, data: { status: 'cancelled', roomId: null } });
    });
    this.changed();
  }

  /** Порча имущества и подобное. */
  charge(id: number, userId: number, amount: number) {
    return this.db.tx(async (tx) => {
      await this.locked(tx, id, 'checked_in');
      await this.payments.charge(tx, id, userId, amount);
    });
  }

  /** Первая ночь оплачивается всегда. */
  private earlyEnd(s: { from: Date }) { const min = addDays(iso(s.from), 1); return today() > min ? today() : min; }

  /** Гость уезжает раньше: неиспользованные ночи не оплачивает. */
  shorten(id: number, userId: number) {
    return this.db.tx(async (tx) => {
      const stay = await this.locked(tx, id, 'checked_in');
      const to = this.earlyEnd(stay); const from = iso(stay.from);
      if (to >= iso(stay.to)) reject('Неиспользованных ночей нет');
      const total = Math.round((stay.total * nights(from, to)) / nights(from, iso(stay.to)));
      if (stay.total > total) await this.payments.uncharge(tx, id, userId, stay.total - total);
      await tx.stay.update({ where: { id }, data: { to: day(to), total } });
    });
  }

  /** Сценарий D: расчёт, отключение ключей, номер в уборку. После сбоя устройства можно повторить: сделанное не повторится. */
  async checkOut(id: number, userId: number, fromDeposit: boolean) {
    await this.db.tx((tx) => this.locked(tx, id, 'checked_in'));
    const money = () => this.payments.money(this.db, id);
    let m = await money();
    if (m.debt > 0 && m.deposit > 0 && fromDeposit) { await this.payments.capture(id, userId); m = await money(); }
    if (m.debt > 0) await this.payments.pay(id, userId);
    if (m.debt < 0) await this.payments.refund(id, userId, (x) => -x.debt);
    if (m.deposit > 0) await this.payments.release(id, userId);
    await this.db.tx(async (tx) => {
      const stay = await this.locked(tx, id, 'checked_in');
      const rest = await this.payments.money(tx, id);
      if (rest.debt || rest.deposit) reject('Расчёт не закрыт: проверьте долг и депозит');
      // Сломанный номер остаётся «не в работе»: в уборку он попадёт после починки
      if (stay.room!.status === 'occupied') await this.rooms.move(tx, stay.roomId!, 'dirty', { userId, source: `stay:${id}` });
      await tx.stay.update({ where: { id }, data: { status: 'closed', closedAt: new Date() } });
      await this.keys.disableAll(tx, id);
    });
    this.changed(); this.events.changed('rooms');
  }
}

@Controller('api/stays')
@Roles('reception')
export class StaysController {
  constructor(private stays: Stays, private documents: Documents, private payments: Payments) {}

  @Get() list(@Query('q') q?: string) { return this.stays.list(read.optional(q, 'Поиск', 60)); }
  @Get('options')
  options(@Query() q: Record<string, string>) {
    return this.stays.options(read.int(q.categoryId, 'Категория', 1, 1e9), read.date(q.to, 'Выезд'));
  }
  @Get(':id') view(@Param('id', ParseIntPipe) id: number) { return this.stays.view(id); }
  @Get(':id/rooms')
  rooms(@Param('id', ParseIntPipe) id: number) { return this.stays.optionsFor(id); }

  @Post('from-booking') fromBooking(@Body() dto: Dto) { return this.stays.fromBooking(read.int(dto.bookingId, 'Бронь', 1, 1e9)); }
  @Post('walk-in') walkIn(@Body() dto: Dto) { return this.stays.walkIn(dto); }
  @Post(':id/guests') addGuest(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { return this.documents.add(id, dto); }
  @Delete(':id/guests/:guest')
  removeGuest(@Param('id', ParseIntPipe) id: number, @Param('guest', ParseIntPipe) guest: number) { return this.documents.remove(id, guest); }

  // Команды ниже отвечают новым состоянием проживания
  @Post(':id/room')
  async room(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto) { await this.stays.chooseRoom(id, read.int(dto.roomId, 'Номер', 1, 1e9)); return this.stays.view(id); }
  @Post(':id/pay')
  async pay(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest) { await this.payments.pay(id, req.user.id); return this.stays.view(id); }
  @Post(':id/deposit')
  async deposit(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto, @Req() req: AuthRequest) {
    await this.payments.hold(id, req.user.id, read.int(dto.amount, 'Депозит', 1, 1_000_000)); return this.stays.view(id);
  }
  @Post(':id/check-in')
  async checkIn(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest) { await this.stays.checkIn(id, req.user.id); return this.stays.view(id); }
  @Post(':id/key')
  async key(@Param('id', ParseIntPipe) id: number) { await this.stays.extraKey(id); return this.stays.view(id); }
  @Post(':id/cancel')
  async cancel(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest) { await this.stays.cancel(id, req.user.id); return this.stays.view(id); }
  @Post(':id/charge')
  async charge(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto, @Req() req: AuthRequest) {
    await this.stays.charge(id, req.user.id, read.int(dto.amount, 'Сумма', 1, 1_000_000)); return this.stays.view(id);
  }
  @Post(':id/shorten')
  async shorten(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest) { await this.stays.shorten(id, req.user.id); return this.stays.view(id); }
  @Post(':id/check-out')
  async checkOut(@Param('id', ParseIntPipe) id: number, @Body() dto: Dto, @Req() req: AuthRequest) {
    await this.stays.checkOut(id, req.user.id, dto.fromDeposit !== false); return this.stays.view(id);
  }
}
