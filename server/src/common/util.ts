import { BadRequestException } from '@nestjs/common';

/** Дата без времени: в базе – Date, в API – строка YYYY-MM-DD. */
export const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
export const iso = (d: Date) => d.toISOString().slice(0, 10);
export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** «Сегодня» по часам отеля (TZ сервера). */
export const today = () => localDay(new Date());

export function reject(message: string): never {
  throw new BadRequestException(message);
}

export type Dto = Record<string, unknown>;

/** Проверка входных данных: каждая функция возвращает готовое значение или отвечает ошибкой 400. */
export const read = {
  text(v: unknown, label: string, max: number): string {
    return read.optional(v, label, max) ?? reject(`Заполните поле «${label}»`);
  },
  optional(v: unknown, label: string, max: number): string | null {
    if (v == null) return null;
    if (typeof v !== 'string') reject(`Поле «${label}»: ожидается текст`);
    const s = (v as string).trim();
    if (s.length > max) reject(`Поле «${label}»: не больше ${max} символов`);
    return s || null;
  },
  int(v: unknown, label: string, min: number, max: number): number {
    const n = typeof v === 'string' && v.trim() ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) reject(`Поле «${label}»: целое число от ${min} до ${max}`);
    return n as number;
  },
  date(v: unknown, label: string): string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) reject(`Поле «${label}»: некорректная дата`);
    const d = day(v as string);
    if (Number.isNaN(d.getTime()) || iso(d) !== v) reject(`Поле «${label}»: некорректная дата`);
    return v as string;
  },
};
