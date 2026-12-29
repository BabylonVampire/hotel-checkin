import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';

/** Если правило базы сработало раньше проверки в коде (например, при одновременных запросах), отвечаем понятно, а не кодом 500. */
@Catch()
export class ErrorsFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e instanceof HttpException) return void res.status(e.getStatus()).json(e.getResponse());
    if (e?.code === 'P2002') {
      const target = String(e.meta?.target ?? '');
      const message = target.includes('room') ? 'Этот номер только что выбрали для другого гостя'
        : target.includes('booking') ? 'По этой брони уже оформляют проживание' : 'Такая запись уже есть';
      return void res.status(409).json({ statusCode: 409, message });
    }
    if (e?.code === 'P2025') return void res.status(404).json({ statusCode: 404, message: 'Запись не найдена' });
    this.log.error(e?.stack ?? e);
    res.status(500).json({ statusCode: 500, message: 'Внутренняя ошибка сервера' });
  }
}
