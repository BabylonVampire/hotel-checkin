import { Controller, Get, Injectable, Logger, OnModuleDestroy, OnModuleInit, Post, Query } from '@nestjs/common';
import { nights } from '../../../shared/domain';
import { Roles } from '../access/access';
import { Db } from '../common/db';
import { Events } from '../common/events';
import { day, iso, read, today } from '../common/util';
import { Devices } from '../devices/devices';

// Блок «Брони»: брони приходят готовыми, мы их ищем, отмечаем использованные и неявки.

@Injectable()
export class Bookings implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  constructor(private db: Db, private devices: Devices, private events: Events) {}

  onModuleInit() {
    this.timer = setInterval(() => this.markNoShows().catch((e) => new Logger('Bookings').error(e)), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  /** Дата заезда прошла, гостя нет: бронь становится неявкой (сценарий E). */
  async markNoShows() {
    const { count } = await this.db.booking.updateMany({
      where: { status: 'confirmed', from: { lt: day(today()) }, stays: { none: { status: { in: ['draft', 'checked_in'] } } } }, data: { status: 'no_show' },
    });
    if (count) this.events.changed('bookings');
  }

  /** Повторный импорт безопасен: брони различаются по номеру, готовые статусы не меняются. */
  async import() {
    const hotel = await this.db.hotel.findFirstOrThrow();
    const categories = new Map((await this.db.category.findMany()).map((c) => [c.name, c]));
    let added = 0; let cancelled = 0;
    for (const b of await this.devices.bookings()) {
      const category = categories.get(b.category);
      if (!category) { new Logger('Bookings').warn(`Бронь ${b.number}: нет категории «${b.category}»`); continue; }
      if (!(await this.db.booking.findUnique({ where: { number: b.number } }))) {
        await this.db.booking.create({
          data: {
            hotelId: hotel.id, number: b.number, lastName: b.lastName, firstName: b.firstName, phone: b.phone, categoryId: category.id,
            from: day(b.from), to: day(b.to), total: category.price * nights(b.from, b.to), payer: b.payer, status: b.cancelled ? 'cancelled' : 'confirmed',
          },
        });
        added++;
      } else if (b.cancelled) {
        cancelled += (await this.db.booking.updateMany({
          where: { number: b.number, status: 'confirmed', stays: { none: { status: { in: ['draft', 'checked_in'] } } } }, data: { status: 'cancelled' },
        })).count;
      }
    }
    if (added || cancelled) this.events.changed('bookings');
    return { added, cancelled };
  }

  /** Без запроса – заезды на сегодня, с запросом – все подтверждённые брони по фамилии, номеру брони или телефону. */
  async search(q: string | null) {
    await this.markNoShows();
    const digits = q?.replace(/\D/g, '') ?? '';
    const list = await this.db.booking.findMany({
      where: { status: 'confirmed', ...(q ? {} : { from: day(today()) }) },
      include: { category: true, stays: { where: { status: 'draft' }, select: { id: true } } }, orderBy: [{ from: 'asc' }, { lastName: 'asc' }],
    });
    const needle = q?.toLowerCase();
    return list.filter((b) => !needle || b.lastName.toLowerCase().startsWith(needle) || b.number.startsWith(needle)
        || (digits.length >= 4 && b.phone.replace(/\D/g, '').includes(digits)))
      .slice(0, 50).map((b) => ({
        id: b.id, number: b.number, guest: `${b.lastName} ${b.firstName}`, phone: b.phone, category: b.category.name,
        from: iso(b.from), to: iso(b.to), total: b.total, payer: b.payer, draftId: b.stays[0]?.id ?? null, canCheckIn: iso(b.from) <= today(),
      }));
  }
}

@Controller('api/bookings')
@Roles('reception')
export class BookingsController {
  constructor(private bookings: Bookings) {}
  @Get() search(@Query('q') q?: string) { return this.bookings.search(read.optional(q, 'Поиск', 60)); }
  @Post('import') import() { return this.bookings.import(); }
}
