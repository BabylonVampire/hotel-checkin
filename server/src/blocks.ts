import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Access, AccessController, AccessGuard } from './access/access';
import { Bookings, BookingsController } from './bookings/bookings';
import { Db } from './common/db';
import { Events, EventsController } from './common/events';
import { DashboardController } from './dashboard/dashboard';
import { Demo, DemoController } from './demo';
import { Devices, DevicesController } from './devices/devices';
import { Documents, DocumentsController } from './documents/documents';
import { ExportController } from './export/export';
import { Keys } from './keys/keys';
import { Payments } from './payments/payments';
import { Rooms, RoomsController } from './rooms/rooms';
import { Ledger, LedgerController } from './stays/ledger';
import { Stays, StaysController } from './stays/stays';

// Каждый блок с диаграммы из части 8 – модуль NestJS. imports показывает, от каких блоков он зависит.
// Приложения ресепшн и горничных и экран «Картины дня» лежат в client/.

@Global()
@Module({ providers: [Db, Events], controllers: [EventsController], exports: [Db, Events] })
class CommonModule {}

@Global()
@Module({ providers: [Access, { provide: APP_GUARD, useClass: AccessGuard }], controllers: [AccessController], exports: [Access] })
class AccessModule {} // Доступ и роли

@Module({ providers: [Devices], exports: [Devices] })
class DevicesModule {} // адаптеры внешних систем

@Module({ providers: [Ledger], controllers: [LedgerController], exports: [Ledger] })
class LedgerModule {} // Учётное ядро: не зависит ни от одного блока

@Module({ imports: [LedgerModule], providers: [Rooms], controllers: [RoomsController], exports: [Rooms] })
class RoomsModule {} // Номерной фонд

@Module({ imports: [DevicesModule], providers: [Bookings], controllers: [BookingsController], exports: [Bookings] })
class BookingsModule {} // Брони

@Module({ imports: [DevicesModule], providers: [Documents], controllers: [DocumentsController], exports: [Documents] })
class DocumentsModule {} // Документы и регистрационная карта

@Module({ imports: [DevicesModule, LedgerModule], providers: [Payments], exports: [Payments] })
class PaymentsModule {} // Оплата и депозит

@Module({ imports: [DevicesModule], providers: [Keys], exports: [Keys] })
class KeysModule {} // Ключи

@Module({ imports: [RoomsModule, DocumentsModule, PaymentsModule, KeysModule], providers: [Stays], controllers: [StaysController] })
class StaysModule {} // Проживания

@Module({ controllers: [ExportController] })
class ExportModule {} // Выгрузка

@Module({ imports: [LedgerModule, BookingsModule], controllers: [DashboardController] })
class DashboardModule {} // Картина дня

@Module({ imports: [RoomsModule, LedgerModule, PaymentsModule, BookingsModule, DevicesModule], providers: [Demo], controllers: [DemoController, DevicesController] })
class DemoModule {}

@Module({
  imports: [CommonModule, AccessModule, LedgerModule, RoomsModule, BookingsModule, DocumentsModule, PaymentsModule, KeysModule, StaysModule,
    ExportModule, DashboardModule, ...(process.env.DEMO === '1' ? [DemoModule] : [])],
})
export class AppModule {}
