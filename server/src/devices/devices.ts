import { Body, Controller, Get, Injectable, Put, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';
import { addDays } from '../../../shared/domain';
import { Dto, today } from '../common/util';

// Внешние системы и устройства (часть 8). В демо вместо них эмуляторы.
// Для настоящего отеля пишется другой класс с теми же методами, остальной код не меняется.

export interface ScannedDocument {
  lastName: string; firstName: string; middleName: string; birthDate: string; citizenship: string; docSeries: string; docNumber: string;
}
export interface ExternalBooking {
  number: string; lastName: string; firstName: string; phone: string; category: string; from: string; to: string; payer?: string; cancelled?: boolean;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PRICE_NIGHTS = [2, 1, 3, 2, 1, 4, 2, 1];
const GUESTS: [string, string, string][] = [
  ['Воронцов', 'Илья', 'Стандарт'], ['Лебедева', 'Марина', 'Стандарт'], ['Гусев', 'Артём', 'Полулюкс'], ['Орлова', 'Дарья', 'Стандарт'],
  ['Мельник', 'Павел', 'Стандарт'], ['Соколова', 'Вера', 'Люкс'], ['Гусева', 'Анна', 'Полулюкс'], ['Титов', 'Роман', 'Стандарт'],
];

@Injectable()
export class Devices {
  /** Что сейчас работает. Выключите, чтобы показать сценарии со сбоем. */
  readonly on = { scanner: true, terminal: true, locks: true };

  private use(device: keyof Devices['on'], message: string) {
    if (!this.on[device]) throw new ServiceUnavailableException(message);
  }

  /** guest – подсказка эмулятору, чтобы документ совпал с бронью. Настоящему сканеру она не нужна. */
  async scan(guest?: { lastName: string; firstName: string }): Promise<ScannedDocument> {
    await wait(300);
    this.use('scanner', 'Сканер не ответил. Введите данные документа вручную');
    const people = [['Воронцов', 'Илья', 'Сергеевич'], ['Крылова', 'Ольга', 'Игоревна'], ['Зуев', 'Максим', 'Олегович'], ['Белова', 'Алина', 'Романовна']];
    const [lastName, firstName, middleName] = guest ? [guest.lastName, guest.firstName, ''] : people[randomInt(people.length)];
    return {
      lastName, firstName, middleName, citizenship: 'Россия', birthDate: `${randomInt(1965, 2004)}-0${randomInt(1, 10)}-${randomInt(10, 28)}`,
      docSeries: '0000', docNumber: String(randomInt(100_000, 999_999)), // серия 0000 не бывает у настоящих паспортов
    };
  }

  /** Платёжный терминал. Возвращает номер чека и маску карты. */
  async terminal(_command: 'pay' | 'hold' | 'capture' | 'release' | 'refund', _amount: number) {
    await wait(300);
    this.use('terminal', 'Терминал не ответил. Деньги не списаны, повторите позже');
    return { receipt: `Ч-${randomBytes(3).toString('hex').toUpperCase()}`, card: '•••• 4242' };
  }

  async writeKey(_room: string, _until: Date): Promise<string> {
    await wait(200);
    this.use('locks', 'Система замков не ответила. Ключ не записан, гость пока не заселён');
    return randomBytes(4).toString('hex').toUpperCase();
  }

  async disableKey(_code: string) {
    await wait(100);
    this.use('locks', 'Система замков не ответила. Ключ не отключён, повторите выселение');
  }

  /** Система бронирования: брони на сегодня и одна отменённая на завтра. */
  async bookings(date = today()): Promise<ExternalBooking[]> {
    const list: ExternalBooking[] = GUESTS.map(([lastName, firstName, category], i) => ({
      number: `${date.replace(/-/g, '')}-${i + 1}`, lastName, firstName, category, phone: `+7 900 000-00-${10 + i}`,
      from: date, to: addDays(date, PRICE_NIGHTS[i]), payer: i === 4 ? 'ООО «Вектор»' : undefined,
    }));
    const next = addDays(date, 1);
    list.push({ number: `${next.replace(/-/g, '')}-0`, lastName: 'Данилов', firstName: 'Олег', category: 'Стандарт', phone: '+7 900 000-00-20', from: next, to: addDays(next, 1), cancelled: true });
    return list;
  }
}

@Controller('api/devices')
export class DevicesController {
  constructor(private devices: Devices) {}
  @Get() get() { return this.devices.on; }
  @Put() set(@Body() dto: Dto) {
    for (const k of ['scanner', 'terminal', 'locks'] as const) if (typeof dto[k] === 'boolean') this.devices.on[k] = dto[k];
    return this.devices.on;
  }
}
