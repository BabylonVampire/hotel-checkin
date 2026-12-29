import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/** Клиент внутри транзакции. */
export type Tx = Prisma.TransactionClient;

@Injectable()
export class Db extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  onModuleInit() { return this.$connect(); }
  onModuleDestroy() { return this.$disconnect(); }

  /** Транзакция с запасом времени: внутри может быть команда устройству. */
  tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.$transaction(fn, { timeout: 15_000, maxWait: 10_000 });
  }
}

// Блокировка строки: пока одна операция работает с объектом, вторая ждёт.
export const lockStay = (tx: Tx, id: number) => tx.$queryRaw`SELECT "id" FROM "Stay" WHERE "id" = ${id} FOR UPDATE`;
export const lockRoom = (tx: Tx, id: number) => tx.$queryRaw`SELECT "id" FROM "Room" WHERE "id" = ${id} FOR UPDATE`;
export const lockBooking = (tx: Tx, id: number) => tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${id} FOR UPDATE`;
