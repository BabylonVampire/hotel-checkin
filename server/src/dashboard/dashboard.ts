import { Controller, Get } from '@nestjs/common';
import { ROOM_ACCOUNT, RoomStatus } from '../../../shared/domain';
import { Roles } from '../access/access';
import { Bookings } from '../bookings/bookings';
import { Db } from '../common/db';
import { addDays } from '../../../shared/domain';
import { day, iso, today } from '../common/util';
import { Ledger } from '../stays/ledger';

// Блок «Картина дня» (сценарий E). Число номеров – это остатки учётных счетов, а не отдельный подсчёт.

@Controller('api/dashboard')
@Roles('manager')
export class DashboardController {
  constructor(private db: Db, private ledger: Ledger, private bookings: Bookings) {}

  @Get()
  async get() {
    await this.bookings.markNoShows();
    const now = day(today()); const start = new Date(`${today()}T00:00:00`);
    const [categories, balances, arrivals, checkedIn, inHouse, departures, noShows] = await Promise.all([
      this.db.category.findMany({ orderBy: { rank: 'asc' } }), this.ledger.balances('rooms', 1),
      this.db.booking.groupBy({ by: ['categoryId'], where: { status: 'confirmed', from: now }, _count: true }),
      this.db.stay.count({ where: { checkedInAt: { gte: start } } }), this.db.stay.count({ where: { status: 'checked_in' } }),
      this.db.stay.count({ where: { status: 'checked_in', to: { lte: now } } }),
      this.db.booking.findMany({ where: { status: 'no_show', from: { gte: day(addDays(today(), -7)) } }, include: { category: true }, orderBy: { from: 'desc' } }),
    ]);
    const rows = categories.map((c) => {
      const rooms = Object.fromEntries((Object.keys(ROOM_ACCOUNT) as RoomStatus[]).map((s) => [s, balances.find((b) => b.account === ROOM_ACCOUNT[s] && b.an[0] === c.name)?.qty ?? 0])) as Record<RoomStatus, number>;
      const expected = arrivals.find((a) => a.categoryId === c.id)?._count ?? 0;
      return { category: c.name, expected, rooms, shortage: Math.max(expected - rooms.verified, 0) };
    });
    return {
      date: today(), expected: rows.reduce((s, r) => s + r.expected, 0), checkedIn, inHouse, departures, categories: rows,
      noShows: noShows.map((b) => ({ number: b.number, guest: `${b.lastName} ${b.firstName}`, category: b.category.name, from: iso(b.from), phone: b.phone })),
    };
  }
}
