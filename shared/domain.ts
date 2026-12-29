// Общие правила предметной области: одни и те же для сервера и браузера (часть 15).

export type RoomStatus = 'dirty' | 'cleaning' | 'clean' | 'verified' | 'occupied' | 'out_of_order';
export type StayStatus = 'draft' | 'checked_in' | 'closed' | 'cancelled';
export type BookingStatus = 'confirmed' | 'used' | 'no_show' | 'cancelled';
export type Role = 'reception' | 'housekeeper' | 'supervisor' | 'manager';

export const ROOM_STATUS: Record<RoomStatus, string> = {
  dirty: 'грязный', cleaning: 'в уборке', clean: 'чистый', verified: 'проверен', occupied: 'занятый', out_of_order: 'не в работе',
};
export const STAY_STATUS: Record<StayStatus, string> = {
  draft: 'оформляется', checked_in: 'заселено', closed: 'закрыто', cancelled: 'отменено',
};
export const BOOKING_STATUS: Record<BookingStatus, string> = {
  confirmed: 'подтверждена', used: 'использована', no_show: 'неявка', cancelled: 'отменена',
};
export const ROLE: Record<Role, string> = {
  reception: 'администратор', housekeeper: 'горничная', supervisor: 'старшая горничная', manager: 'менеджер смены',
};

/** Переходы статусов номера (часть 11). Каждый переход – класс проводок из плана счетов «Номера» (часть 12). */
export const ROOM_TRANSITIONS: { from: RoomStatus; to: RoomStatus; posting: string; roles: Role[] }[] = [
  { from: 'dirty', to: 'cleaning', posting: 'Взяли в уборку', roles: ['housekeeper', 'supervisor'] },
  { from: 'cleaning', to: 'clean', posting: 'Убрали', roles: ['housekeeper', 'supervisor'] },
  { from: 'clean', to: 'verified', posting: 'Проверили', roles: ['supervisor'] },
  { from: 'verified', to: 'occupied', posting: 'Заселение', roles: [] }, // только через заселение
  { from: 'occupied', to: 'dirty', posting: 'Выезд', roles: [] }, // только через выселение
  ...(['dirty', 'cleaning', 'clean', 'verified', 'occupied'] as RoomStatus[]).map((from) => ({
    from, to: 'out_of_order' as RoomStatus, posting: 'Поломка', roles: ['housekeeper', 'supervisor', 'reception'] as Role[],
  })),
  { from: 'out_of_order', to: 'dirty', posting: 'Починили', roles: ['supervisor', 'reception'] },
];

export const findTransition = (from: RoomStatus, to: RoomStatus) => ROOM_TRANSITIONS.find((t) => t.from === from && t.to === to);
/** Переходы, которые сотрудник с этой ролью может сделать руками. */
export const manualTransitions = (from: RoomStatus, role: Role) => ROOM_TRANSITIONS.filter((t) => t.from === from && t.roles.includes(role));

/** Синтетические счета плана «Номера». */
export const ROOM_ACCOUNT: Record<RoomStatus, string> = {
  dirty: 'Грязные', cleaning: 'В уборке', clean: 'Чистые', verified: 'Проверенные', occupied: 'Занятые', out_of_order: 'Не в работе',
};
/** Синтетические счета плана «Деньги гостя». */
export const MONEY = { debt: 'Гость должен', paid: 'Оплачено картой', deposit: 'Депозит заблокирован' } as const;

/** Ночи, а не сутки: заезд 10-го и выезд 12-го – две ночи. */
export const nights = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86_400_000).toISOString().slice(0, 10);

/** Условия заселения (часть 8, блок «Проверка условий»). */
export interface Conditions { documents: boolean; cards: boolean; room: boolean; guarantee: boolean }
export const CONDITION: Record<keyof Conditions, string> = {
  documents: 'документ основного гостя внесён', cards: 'регистрационные карты подписаны',
  room: 'выбран проверенный номер', guarantee: 'есть оплата или депозит',
};
export const missing = (c: Conditions) => (Object.keys(CONDITION) as (keyof Conditions)[]).filter((k) => !c[k]).map((k) => CONDITION[k]);
