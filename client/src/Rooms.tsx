import { useState } from 'react';
import { manualTransitions, Role, ROOM_STATUS, RoomStatus } from '../../shared/domain';
import { api, Room, time, useAction, useLive } from './api';
import { ErrorLine, Status } from './ui';

// Экран 4. Номера: сценарий C. Рассчитан на планшет и телефон горничной.

const ACTION: Partial<Record<RoomStatus, string>> = { cleaning: 'Взять в уборку', clean: 'Убрано', verified: 'Проверено', out_of_order: 'Поломка', dirty: 'Починили' };
const ORDER: RoomStatus[] = ['dirty', 'cleaning', 'clean', 'verified', 'out_of_order', 'occupied'];

export default function Rooms({ role }: { role: Role }) {
  const { data, error: loadError, reload } = useLive<Room[]>('rooms');
  const [filter, setFilter] = useState<RoomStatus | 'work'>('work');
  const { busy, error, run } = useAction();
  const move = (r: Room, status: RoomStatus) => {
    const reason = status === 'out_of_order' ? prompt(`Что сломалось в номере ${r.number}?`)?.trim() : undefined;
    if (status === 'out_of_order' && !reason) return;
    run(async () => { try { await api('POST', `rooms/${r.id}/status`, { status, reason }); } finally { await reload(); } });
  };
  const work: RoomStatus[] = role === 'housekeeper' ? ['dirty', 'cleaning'] : role === 'supervisor' ? ['dirty', 'cleaning', 'clean', 'out_of_order'] : ORDER;
  const shown = (data ?? []).filter((r) => (filter === 'work' ? work.includes(r.status) : r.status === filter)).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.number.localeCompare(b.number));
  return (
    <div className="stack">
      <h1>{role === 'reception' ? 'Номера' : 'Номера на уборку'}</h1>
      <div className="row" role="group" aria-label="Показать номера">
        <button aria-pressed={filter === 'work'} onClick={() => setFilter('work')}>{role === 'reception' ? 'Все' : 'Моя работа'}</button>
        {ORDER.map((s) => <button key={s} aria-pressed={filter === s} onClick={() => setFilter(s)}>{ROOM_STATUS[s]} {data?.filter((r) => r.status === s).length ?? ''}</button>)}
      </div>
      <ErrorLine text={error || loadError} />
      <div className="cards">
        {shown.map((r) => {
          const all = manualTransitions(r.status, role);
          return (
            <article key={r.id} className="panel stack">
              <div className="row between"><b className="number">{r.number}</b><Status s={r.status} /></div>
              <span className="muted">{r.category.name}{r.note ? `, ${r.note}` : ''}<br />с {time(r.changedAt)}</span>
              <div className="row">{all.map((t) => <button key={t.to} className={t.to === 'out_of_order' ? 'quiet' : 'primary'} disabled={busy} onClick={() => move(r, t.to)}>{ACTION[t.to]}</button>)}</div>
            </article>
          );
        })}
      </div>
      {data && !shown.length && <p className="muted">Таких номеров нет</p>}
    </div>
  );
}
