import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conditions, Role, RoomStatus, StayStatus } from '../../shared/domain';

export interface User { id: number; name: string; login: string; role: Role }
export interface Room { id: number; number: string; status: RoomStatus; note: string | null; changedAt: string; category: { name: string } }
export interface Category { id: number; name: string; price: number }
export interface Booking { id: number; number: string; guest: string; phone: string; category: string; from: string; to: string; total: number; payer: string | null; draftId: number | null; canCheckIn: boolean }
export interface StayRow { id: number; status: StayStatus; room: string | null; category: string; from: string; to: string; guest: string }
export interface Option { categoryId: number; category: string; price: number; upgrade: boolean; free: number; rooms: { id: number; number: string }[]; clean: number; cleaning: number; dirty: number }
export interface Guest { id: number; isMain: boolean; name: string; document: string; scanned: boolean; printed: boolean; signed: boolean }
export interface Stay {
  id: number; status: StayStatus; booking: string | null; bookingGuest: string | null; category: string;
  room: { id: number; number: string; category: string; status: RoomStatus } | null;
  from: string; to: string; nights: number; total: number; payer: string | null; early: boolean;
  money: { charged: boolean; debt: number; deposit: number; paid: number }; conditions: Conditions; missing: string[]; guests: Guest[];
  payments: { id: number; type: 'pay' | 'hold' | 'capture' | 'release' | 'refund'; amount: number; status: 'pending' | 'success' | 'declined'; receipt: string | null }[];
  keys: { code: string; validUntil: string; disabled: boolean }[];
}
export interface Card { stayId: number; name: string; birthDate: string; citizenship: string; document: string; category: string; room: string | null; from: string; to: string }

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${url}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new ApiError('Нет связи с сервером', 0); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== 'login' && url !== 'me') window.dispatchEvent(new Event('signed-out'));
  if (!res.ok) throw new ApiError(data.message ?? `Ошибка ${res.status}`, res.status);
  return data as T;
}

/** Загружает данные и обновляет их, когда сервер сообщает об изменениях (SSE). */
export function useLive<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const turn = useRef(0);
  const reload = useCallback(async () => {
    if (!url) return;
    const mine = ++turn.current; // ответ на устаревший запрос не должен затереть новый
    try { const d = await api<T>('GET', url); if (mine === turn.current) { setData(d); setError(''); } }
    catch (e) { if (mine === turn.current) setError((e as Error).message); }
  }, [url]);
  useEffect(() => {
    reload();
    window.addEventListener('live', reload);
    return () => { turn.current++; window.removeEventListener('live', reload); };
  }, [reload]);
  return { data, error, reload, setData };
}

/** Выполняет действие, не даёт нажать второй раз и показывает ошибку. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { lock.current = false; setBusy(false); }
  };
  return { busy, error, run, setError };
}

export const rub = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;
export const date = (s: string) => s.split('-').reverse().join('.');
export const short = (s: string) => date(s).slice(0, 5);
export const time = (s: string) => new Date(s).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
export const nightsText = (n: number) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'ночь' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'ночи' : 'ночей'}`;
export function todayIso(shift = 0) {
  const d = new Date(); d.setDate(d.getDate() + shift);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
