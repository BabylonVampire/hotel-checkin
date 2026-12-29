import { Body, Controller, Injectable, Param, ParseIntPipe, Post, Req } from '@nestjs/common';
import { Access, AuthRequest, Roles } from '../access/access';
import { Db, lockStay } from '../common/db';
import { Dto, day, iso, read, reject, today } from '../common/util';
import { Devices } from '../devices/devices';

// Блок «Документы и регистрационная карта».

@Injectable()
export class Documents {
  constructor(private db: Db, private access: Access) {}

  private async draft(tx: Parameters<Parameters<Db['tx']>[0]>[0], stayId: number) {
    await lockStay(tx, stayId);
    const stay = await tx.stay.findUniqueOrThrow({ where: { id: stayId }, include: { guests: true } });
    if (stay.status !== 'draft') reject('Гостей меняют только до заселения');
    return stay;
  }

  /** Первый внесённый гость – основной, остальные – сопровождающие. */
  add(stayId: number, dto: Dto) {
    const birthDate = read.date(dto.birthDate, 'Дата рождения');
    if (birthDate > today()) reject('Дата рождения не может быть в будущем');
    const data = {
      lastName: read.text(dto.lastName, 'Фамилия', 60), firstName: read.text(dto.firstName, 'Имя', 60),
      middleName: read.optional(dto.middleName, 'Отчество', 60), birthDate: day(birthDate),
      citizenship: read.text(dto.citizenship, 'Гражданство', 60), docSeries: read.optional(dto.docSeries, 'Серия', 10),
      docNumber: read.text(dto.docNumber, 'Номер документа', 20), scanned: dto.scanned === true,
    };
    return this.db.tx(async (tx) => {
      const { guests } = await this.draft(tx, stayId);
      if (guests.some((g) => g.docNumber === data.docNumber && g.docSeries === data.docSeries)) reject('Этот документ уже внесён');
      return tx.guest.create({ data: { ...data, stayId, isMain: guests.length === 0 }, select: { id: true } });
    });
  }

  remove(stayId: number, guestId: number) {
    return this.db.tx(async (tx) => {
      const { guests } = await this.draft(tx, stayId);
      const guest = guests.find((g) => g.id === guestId) ?? reject('Гость не найден');
      if (guest.isMain && guests.length > 1) reject('Сначала удалите сопровождающих');
      await tx.guest.delete({ where: { id: guestId } });
      return { ok: true };
    });
  }

  /** Данные для печати. Полные паспортные данные выходят из системы только здесь и в выгрузке, оба раза с записью в журнал. */
  async print(guestId: number, who: string) {
    const g = await this.db.guest.findUniqueOrThrow({ where: { id: guestId }, include: { stay: { include: { room: true, category: true } } } });
    if (g.stay.status !== 'draft') reject('Карту печатают при заселении');
    await this.db.registrationCard.upsert({ where: { guestId }, create: { guestId }, update: { printedAt: new Date() } });
    await this.access.log(who, 'просмотр паспортных данных', `карта гостя ${guestId}, проживание ${g.stayId}`);
    return {
      stayId: g.stayId, name: [g.lastName, g.firstName, g.middleName].filter(Boolean).join(' '), birthDate: iso(g.birthDate), citizenship: g.citizenship,
      document: [g.docSeries, g.docNumber].filter(Boolean).join(' '), category: g.stay.category.name, room: g.stay.room?.number ?? null,
      from: iso(g.stay.from), to: iso(g.stay.to),
    };
  }

  async sign(guestId: number) {
    const { count } = await this.db.registrationCard.updateMany({
      where: { guestId, signedAt: null, guest: { stay: { status: 'draft' } } }, data: { signedAt: new Date() },
    });
    if (!count) reject('Сначала распечатайте карту');
    return { ok: true };
  }
}

@Controller('api')
@Roles('reception')
export class DocumentsController {
  constructor(private documents: Documents, private devices: Devices, private db: Db) {}

  @Post('documents/scan')
  async scan(@Body() dto?: Dto) {
    const stay = dto?.stayId == null ? null : await this.db.stay.findUnique({ where: { id: read.int(dto.stayId, 'Проживание', 1, 1e9) }, include: { booking: true, guests: true } });
    return this.devices.scan(stay && !stay.guests.length ? stay.booking ?? undefined : undefined);
  }

  @Post('guests/:id/card') print(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest) { return this.documents.print(id, req.user.login); }
  @Post('guests/:id/sign') sign(@Param('id', ParseIntPipe) id: number) { return this.documents.sign(id); }
}
