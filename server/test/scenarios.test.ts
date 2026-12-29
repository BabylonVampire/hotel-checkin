import { createRequire } from 'node:module';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays } from '../../shared/domain';
import type { Db } from '../src/common/db';
import { createApp } from '../dist/server/src/main.js';

// Сценарии A–F из части 6 через настоящий API и настоящую базу.

let app: INestApplication; let url = ''; let db: Db;
const cookies: Record<string, string> = {};
const now = new Date(); const p = (n: number) => String(n).padStart(2, '0');
const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;

async function call(who: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${url}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', cookie: cookies[who] ?? '' }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data: any = text; try { data = JSON.parse(text); } catch { /* файл */ }
  return { status: res.status, data };
}
const ok = async (...a: Parameters<typeof call>) => { const r = await call(...a); expect(r.status, JSON.stringify(r.data)).toBeLessThan(300); return r.data; };
const fail = async (text: string, ...a: Parameters<typeof call>) => { const r = await call(...a); expect(r.status).toBeGreaterThanOrEqual(400); expect(String(r.data.message)).toContain(text); };
const room = async (number: string) => (await ok('admin', 'GET', 'rooms')).find((r: any) => r.number === number);
const booking = async (name: string) => (await ok('admin', 'GET', `bookings?q=${encodeURIComponent(name)}`))[0];

let doc = 200000;
async function addGuest(stay: number, sign = true) {
  const g = await ok('admin', 'POST', `stays/${stay}/guests`, { lastName: 'Тестов', firstName: 'Тест', birthDate: '1990-01-01', citizenship: 'Россия', docSeries: '0000', docNumber: String(doc++) });
  if (sign) { await ok('admin', 'POST', `guests/${g.id}/card`); await ok('admin', 'POST', `guests/${g.id}/sign`); }
  return g.id as number;
}
/** Всё готово к заселению, осталось выдать ключ. */
async function prepared(name = 'Воронцов', number = '412', deposit?: number) {
  const { id } = await ok('admin', 'POST', 'stays/from-booking', { bookingId: (await booking(name)).id });
  await addGuest(id);
  await ok('admin', 'POST', `stays/${id}/room`, { roomId: (await room(number)).id });
  await ok('admin', 'POST', `stays/${id}/${deposit ? 'deposit' : 'pay'}`, { amount: deposit });
  return id as number;
}
const devices = (d: object) => ok('manager', 'PUT', 'devices', d);

beforeAll(async () => {
  app = await createApp(); await app.listen(0, '127.0.0.1'); url = await app.getUrl(); db = app.get(createRequire(import.meta.url)('../dist/server/src/common/db.js').Db);
  for (const login of ['admin', 'maid', 'senior', 'manager']) {
    const res = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login, password: 'demo' }) });
    cookies[login] = res.headers.get('set-cookie')!.split(';')[0];
  }
});
beforeEach(async () => { await devices({ scanner: true, terminal: true, locks: true }); await ok('manager', 'POST', 'demo/reset'); });
afterAll(() => app?.close());

/** После каждого сценария учёт обязан сходиться. */
async function ledgerIsFine() {
  const l = await ok('manager', 'GET', 'ledger');
  expect(l.check.wrong).toEqual([]);
  expect(l.check.inLedger).toBe(l.check.rooms);
  for (const r of [...l.rooms, ...l.money]) expect(r.opening + r.debit - r.credit).toBe(r.closing);
  return l;
}

describe('A. Заселение по брони', () => {
  it('гость получает ключ до 12:00 дня выезда, номер занят, бронь использована', async () => {
    const b = await booking('ворон');
    const id = await prepared();
    const s = await ok('admin', 'POST', `stays/${id}/check-in`);
    expect(s.status).toBe('checked_in');
    expect(s.money).toMatchObject({ debt: 0, paid: b.total });
    expect(new Date(s.keys[0].validUntil).getTime()).toBe(new Date(`${b.to}T12:00:00`).getTime());
    expect((await room('412')).status).toBe('occupied');
    expect(await booking('ворон')).toBeUndefined();
    await ledgerIsFine();
  });

  it('пока условия не выполнены, заселить нельзя', async () => {
    const { id } = await ok('admin', 'POST', 'stays/from-booking', { bookingId: (await booking('Воронцов')).id });
    await fail('документ', 'admin', 'POST', `stays/${id}/check-in`);
    const g = await addGuest(id, false);
    await fail('распечатайте', 'admin', 'POST', `guests/${g}/sign`);
    await ok('admin', 'POST', `stays/${id}/room`, { roomId: (await room('412')).id });
    await ok('admin', 'POST', `stays/${id}/pay`);
    await fail('карты подписаны', 'admin', 'POST', `stays/${id}/check-in`);
  });

  it('непроверенный номер выбрать нельзя, а сломавшийся после выбора – заселить', async () => {
    const id = await prepared();
    for (const n of ['406', '405', '403', '409', '401']) await fail('не проверен', 'admin', 'POST', `stays/${id}/room`, { roomId: (await room(n)).id });
    await ok('maid', 'POST', `rooms/${(await room('412')).id}/status`, { status: 'out_of_order', reason: 'Течёт кран' });
    await fail('проверенный номер', 'admin', 'POST', `stays/${id}/check-in`);
  });

  it('A1: нет готового номера – видно, сколько убирают; возможен апгрейд, понижение – нет', async () => {
    const { id } = await ok('admin', 'POST', 'stays/from-booking', { bookingId: (await booking('Гусев')).id });
    const [semi, lux] = await ok('admin', 'GET', `stays/${id}/rooms`);
    expect(semi).toMatchObject({ category: 'Полулюкс', rooms: [], clean: 1, cleaning: 1 });
    expect(lux.upgrade).toBe(true); expect(lux.rooms.length).toBeGreaterThan(0);
    await fail('ниже', 'admin', 'POST', `stays/${id}/room`, { roomId: (await room('412')).id });
    expect((await ok('admin', 'POST', `stays/${id}/room`, { roomId: lux.rooms[0].id })).room.category).toBe('Люкс');
  });

  it('A2: сканер не работает – документ вводят вручную', async () => {
    await devices({ scanner: false });
    await fail('вручную', 'admin', 'POST', 'documents/scan');
    await ok('admin', 'POST', `stays/${await prepared()}/check-in`);
  });

  it('замки не ответили – ничего не изменилось, повтор проходит', async () => {
    const id = await prepared();
    await devices({ locks: false });
    await fail('замков', 'admin', 'POST', `stays/${id}/check-in`);
    expect((await room('412')).status).toBe('verified');
    await ledgerIsFine();
    await devices({ locks: true });
    await ok('admin', 'POST', `stays/${id}/check-in`);
  });

  it('терминал отказал – проводок нет; двойной клик не списывает дважды', async () => {
    const { id } = await ok('admin', 'POST', 'stays/from-booking', { bookingId: (await booking('Воронцов')).id });
    await devices({ terminal: false });
    await fail('Терминал', 'admin', 'POST', `stays/${id}/pay`);
    expect((await ok('admin', 'GET', `stays/${id}`)).money).toMatchObject({ charged: false, paid: 0 });
    await devices({ terminal: true });
    const both = await Promise.all([call('admin', 'POST', `stays/${id}/pay`), call('admin', 'POST', `stays/${id}/pay`)]);
    expect(both.filter((r) => r.status < 300)).toHaveLength(1);
  });

  it('две стойки одновременно выбирают один номер – получает одна', async () => {
    const ids = await Promise.all(['Воронцов', 'Лебедева'].map(async (n) => (await ok('admin', 'POST', 'stays/from-booking', { bookingId: (await booking(n)).id })).id));
    const roomId = (await room('412')).id;
    const res = await Promise.all(ids.map((id) => call('admin', 'POST', `stays/${id}/room`, { roomId })));
    expect(res.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('гость ушёл до ключа – деньги возвращены, номер снова свободен', async () => {
    const id = await prepared();
    const s = await ok('admin', 'POST', `stays/${id}/cancel`);
    expect(s).toMatchObject({ status: 'cancelled', room: null, money: { debt: 0, deposit: 0, paid: 0 } });
    expect(await booking('Воронцов')).toBeTruthy();
    await ledgerIsFine();
  });
});

describe('B. Гость без брони', () => {
  const walkIn = async (category: string, number: string) => {
    const c = (await ok('admin', 'GET', 'categories')).find((x: any) => x.name === category);
    return { categoryId: c.id, roomId: (await room(number)).id, to: addDays(today, 2) };
  };
  it('создаётся проживание без брони, дальше как в A', async () => {
    const { id } = await ok('admin', 'POST', 'stays/walk-in', await walkIn('Стандарт', '408'));
    await addGuest(id); await addGuest(id); // с сопровождающим
    await ok('admin', 'POST', `stays/${id}/deposit`, { amount: 3000 });
    const s = await ok('admin', 'POST', `stays/${id}/check-in`);
    expect(s).toMatchObject({ booking: null, total: 10000, status: 'checked_in', money: { debt: 10000, deposit: 3000 } });
    expect((await ok('admin', 'POST', `stays/${id}/key`)).keys).toHaveLength(2);
    await ledgerIsFine();
  });
  it('номера, обещанные броням, гостю без брони не отдают', async () => {
    await db.booking.updateMany({ where: { status: 'confirmed' }, data: { categoryId: (await walkIn('Люкс', '601')).categoryId } });
    await fail('обещаны', 'admin', 'POST', 'stays/walk-in', await walkIn('Люкс', '601'));
  });
});

describe('C. Горничная готовит номер', () => {
  it('грязный → в уборке → чистый → проверен, проверяет старшая', async () => {
    const id = (await room('403')).id; const set = (status: string) => [`rooms/${id}/status`, { status }] as const;
    await fail('нельзя', 'maid', 'POST', ...set('verified'));
    await ok('maid', 'POST', ...set('cleaning'));
    expect((await room('403')).note).toBe('Мария К.');
    await ok('maid', 'POST', ...set('clean'));
    await fail('другая роль', 'maid', 'POST', ...set('verified'));
    await ok('senior', 'POST', ...set('verified'));
    await fail('заселении', 'senior', 'POST', ...set('occupied'));
    await ledgerIsFine();
  });
  it('C1: сломанный номер возвращается в работу грязным', async () => {
    const id = (await room('412')).id;
    await fail('Причина', 'maid', 'POST', `rooms/${id}/status`, { status: 'out_of_order' });
    await ok('maid', 'POST', `rooms/${id}/status`, { status: 'out_of_order', reason: 'Окно' });
    await ok('senior', 'POST', `rooms/${id}/status`, { status: 'dirty' });
    expect((await room('412')).status).toBe('dirty');
    await ledgerIsFine();
  });
});

describe('D. Выселение', () => {
  it('пример из части 12: удержание из депозита, остатки нулевые', async () => {
    const id = await prepared('Воронцов', '412'); // 2 ночи по 5000, оплачены
    await ok('admin', 'POST', `stays/${id}/deposit`, { amount: 3000 });
    await ok('admin', 'POST', `stays/${id}/check-in`);
    await ok('admin', 'POST', `stays/${id}/charge`, { amount: 1000 });
    const s = await ok('admin', 'POST', `stays/${id}/check-out`, { fromDeposit: true });
    expect(s).toMatchObject({ status: 'closed', money: { debt: 0, deposit: 0, paid: 11000 } });
    expect(s.keys.every((k: any) => k.disabled)).toBe(true);
    expect((await room('412')).status).toBe('dirty');
    const kinds = (await db.posting.findMany({ where: { OR: [{ debitAn: { has: `stay:${id}` } }, { creditAn: { has: `stay:${id}` } }] }, orderBy: { id: 'asc' } })).map((x) => `${x.kind} ${x.qty}`);
    expect(kinds).toEqual(['Начисление 10000', 'Оплата 10000', 'Блокировка депозита 3000', 'Начисление 1000', 'Оплата 1000', 'Снятие блокировки 3000']);
    const l = await ledgerIsFine();
    expect(l.money.find((m: any) => m.account === 'Оплачено картой').closing).toBe(11000);
    expect((await ok('manager', 'POST', 'ledger/close-shift')).total).toBe(11000);
    expect((await ledgerIsFine()).money.find((m: any) => m.account === 'Оплачено картой').closing).toBe(0);
  });
  it('замки не ответили – проживание открыто, повтор не списывает деньги второй раз', async () => {
    const s = (await ok('admin', 'GET', 'stays?q=401'))[0];
    await devices({ locks: false });
    await fail('замков', 'admin', 'POST', `stays/${s.id}/check-out`, {});
    expect((await room('401')).status).toBe('occupied');
    await devices({ locks: true });
    expect((await ok('admin', 'POST', `stays/${s.id}/check-out`, {})).money).toMatchObject({ debt: 0, deposit: 0, paid: 5000 });
  });
  it('ранний отъезд: лишние ночи возвращаются на карту', async () => {
    const id = await prepared('Воронцов', '412');
    await ok('admin', 'POST', `stays/${id}/check-in`);
    expect((await ok('admin', 'POST', `stays/${id}/shorten`)).money.debt).toBe(-5000);
    expect((await ok('admin', 'POST', `stays/${id}/check-out`, {})).money).toMatchObject({ debt: 0, paid: 5000 });
    await ledgerIsFine();
  });
});

describe('E. Картина дня', () => {
  it('показывает заезды, готовность и неявки, цифры меняются после уборки', async () => {
    const row = async () => (await ok('manager', 'GET', 'dashboard')).categories[0];
    expect(await row()).toMatchObject({ category: 'Стандарт', expected: 5, shortage: 2, rooms: { verified: 3, occupied: 2 } });
    await ok('senior', 'POST', `rooms/${(await room('406')).id}/status`, { status: 'verified' });
    expect((await row()).shortage).toBe(1);
    expect((await ok('manager', 'GET', 'dashboard')).noShows[0].guest).toBe('Рябов Семён');
  });
});

describe('F. Выгрузка для МВД', () => {
  it('каждый гость попадает в файл один раз, просмотр записан в журнал', async () => {
    const id = await prepared(); await ok('admin', 'POST', `stays/${id}/check-in`);
    const range = { from: addDays(today, -1), to: today };
    const b = await ok('admin', 'POST', 'export', range);
    expect(b.guests).toBe(4);
    const file = await fetch(`${url}/api/export/${b.id}/file`, { headers: { cookie: cookies.admin } });
    expect(file.headers.get('content-disposition')).toContain('.xlsx');
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 2).toString()).toBe('PK'); // xlsx – это zip
    const rows = JSON.parse((await db.exportBatch.findUniqueOrThrow({ where: { id: b.id } })).content);
    expect(rows).toHaveLength(4);
    expect(rows.find((x: string[]) => x[0] === 'Тестов')).toMatchObject({ length: 10, 5: '0000', 7: '412' });
    await fail('новых гостей нет', 'admin', 'POST', 'export', range);
    expect((await ok('manager', 'GET', 'access-log'))[0].action).toBe('просмотр паспортных данных');
  });
});

describe('Доступ', () => {
  it('каждая роль видит только своё', async () => {
    expect((await call('никто', 'GET', 'rooms')).status).toBe(401);
    for (const [who, path] of [['maid', 'stays'], ['maid', 'ledger'], ['maid', 'export'], ['manager', 'stays'], ['admin', 'dashboard']]) expect((await call(who, 'GET', path)).status).toBe(403);
  });
  it('номер документа на экране скрыт', async () => {
    const s = (await ok('admin', 'GET', 'stays?q=401'))[0];
    expect((await ok('admin', 'GET', `stays/${s.id}`)).guests[0].document).toMatch(/^•+\d{3}$/);
  });
  it('проводку нельзя изменить даже запросом к базе', async () => {
    await expect(db.posting.updateMany({ data: { qty: 5 } })).rejects.toThrow('нельзя изменить');
  });
});
