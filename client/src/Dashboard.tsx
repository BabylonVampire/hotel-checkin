import { ROOM_STATUS, RoomStatus } from '../../shared/domain';
import { date, short, useLive } from './api';
import { ErrorLine } from './ui';

// Экран 5. Картина дня: сценарий E.

interface Data {
  date: string; expected: number; checkedIn: number; inHouse: number; departures: number;
  categories: { category: string; expected: number; shortage: number; rooms: Record<RoomStatus, number> }[];
  noShows: { number: string; guest: string; category: string; from: string; phone: string }[];
}
const COLUMNS: RoomStatus[] = ['verified', 'clean', 'cleaning', 'dirty', 'occupied', 'out_of_order'];

export default function Dashboard() {
  const { data: d, error } = useLive<Data>('dashboard');
  if (!d) return <ErrorLine text={error} />;
  const short_ = d.categories.filter((c) => c.shortage > 0);
  return (
    <div className="stack">
      <h1>Картина дня, {date(d.date)}</h1><ErrorLine text={error} />
      <div className="tiles">{[['Ждём сегодня', d.expected], ['Уже заселено', d.checkedIn], ['Живут сейчас', d.inHouse], ['Должны выехать', d.departures]].map(([t, n]) => <div key={t} className="panel tile"><b>{n}</b><span>{t}</span></div>)}</div>
      {short_.map((c) => <p key={c.category} className="warn panel">«{c.category}»: готовых номеров {c.rooms.verified}, заездов {c.expected}. Не хватает {c.shortage}, уберите их первыми.</p>)}
      <section className="panel"><h2>Готовность номеров</h2><div className="scroll"><table>
        <thead><tr><th>Категория</th><th className="num">Заездов</th>{COLUMNS.map((s) => <th key={s} className="num">{ROOM_STATUS[s]}</th>)}</tr></thead>
        <tbody>{d.categories.map((c) => <tr key={c.category}><td><b>{c.category}</b></td><td className="num">{c.expected}</td>{COLUMNS.map((s) => <td key={s} className={`num ${s === 'verified' && c.shortage ? 'warn' : ''}`}>{c.rooms[s]}</td>)}</tr>)}</tbody>
      </table></div></section>
      <section className="panel"><h2>Не приехали за неделю</h2>
        {d.noShows.map((b) => <div key={b.number} className="row between"><span><b>{b.guest}</b> <span className="muted">бронь {b.number}, {b.category}, {b.phone}</span></span><span>{short(b.from)}</span></div>)}
        {!d.noShows.length && <p className="muted">Все гости приехали</p>}</section>
    </div>
  );
}
