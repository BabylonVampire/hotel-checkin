import { Body, Controller, Get, Param, ParseIntPipe, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import writeXlsxFile from 'write-excel-file/node';
import { Access, AuthRequest, Roles } from '../access/access';
import { Db } from '../common/db';
import { day, Dto, iso, localDay, read, reject } from '../common/util';

// Блок «Выгрузка»: файл для регистрации гостей в МВД (сценарий F). Передаёт его сотрудник.

const HEAD = ['Фамилия', 'Имя', 'Отчество', 'Дата рождения', 'Гражданство', 'Серия', 'Номер документа', 'Номер в отеле', 'Заезд', 'Выезд'];
const WIDTH = [18, 14, 18, 15, 16, 9, 18, 15, 12, 12];

/** Файл Excel, а не CSV: колонки не зависят от настроек Windows, а нули в начале серии не пропадают, потому что все ячейки текстовые. */
function toExcel(rows: string[][]): Promise<Buffer> {
  const cell = (v: string) => ({ type: String, value: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('.') : v });
  return writeXlsxFile([HEAD.map((value) => ({ type: String, value, fontWeight: 'bold' as const })), ...rows.map((r) => r.map(cell))],
    { sheet: 'Гости', columns: WIDTH.map((width) => ({ width })), stickyRowsCount: 1 }).toBuffer();
}

@Controller('api/export')
@Roles('reception', 'manager')
export class ExportController {
  constructor(private db: Db, private access: Access) {}

  @Get()
  async list() {
    const waiting = await this.db.stay.count({ where: { exportId: null, checkedInAt: { not: null } } });
    const files = await this.db.exportBatch.findMany({ orderBy: { id: 'desc' }, take: 30, select: { id: true, from: true, to: true, createdAt: true, guests: true, user: { select: { name: true } } } });
    return { waiting, files: files.map((f) => ({ ...f, from: iso(f.from), to: iso(f.to), user: f.user.name })) };
  }

  @Post()
  async create(@Body() dto: Dto, @Req() req: AuthRequest) {
    const from = read.date(dto.from, 'С'); const to = read.date(dto.to, 'По');
    if (from > to) reject('Начало периода позже конца');
    const end = new Date(`${to}T00:00:00`); end.setDate(end.getDate() + 1);
    const batch = await this.db.tx(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(13)`; // одно проживание не попадёт в два файла
      const stays = await tx.stay.findMany({
        where: { exportId: null, checkedInAt: { gte: new Date(`${from}T00:00:00`), lt: end } }, include: { guests: true, room: true }, orderBy: { id: 'asc' },
      });
      if (!stays.length) reject('За этот период новых гостей нет');
      const rows = stays.flatMap((s) => s.guests.map((g) => [
        g.lastName, g.firstName, g.middleName, iso(g.birthDate), g.citizenship, g.docSeries, g.docNumber, s.room?.number, localDay(s.checkedInAt!), iso(s.to),
      ].map((v) => v ?? '')));
      const b = await tx.exportBatch.create({ data: { from: day(from), to: day(to), userId: req.user.id, guests: rows.length, content: JSON.stringify(rows) } });
      await tx.stay.updateMany({ where: { id: { in: stays.map((s) => s.id) } }, data: { exportId: b.id } });
      return b;
    });
    return { id: batch.id, guests: batch.guests };
  }

  @Get(':id/file')
  async file(@Param('id', ParseIntPipe) id: number, @Req() req: AuthRequest, @Res() res: Response) {
    const b = await this.db.exportBatch.findUniqueOrThrow({ where: { id } });
    await this.access.log(req.user.login, 'просмотр паспортных данных', `файл для МВД ${id}`);
    const file = await toExcel(JSON.parse(b.content));
    res.attachment(`mvd-${iso(b.from)}-${iso(b.to)}-${id}.xlsx`).set('Cache-Control', 'no-store').send(file);
  }
}
