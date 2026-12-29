import { FormEvent, useEffect, useState } from 'react';
import { nights } from '../../shared/domain';
import { api, Booking, Category, date, nightsText, Option, rub, short, StayRow, todayIso, useAction, useLive } from './api';
import { ErrorLine } from './ui';

// Экран 1. Стойка: с него начинаются сценарии A, B, D и F.

const go = (page: string, id: number) => { location.hash = `#/${page}/${id}`; };

export default function Desk() {
  const [text, setText] = useState(''); const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 200); return () => clearTimeout(t); }, [text]);
  const param = q ? `?q=${encodeURIComponent(q)}` : '';
  const bookings = useLive<Booking[]>(`bookings${param}`);
  const stays = useLive<StayRow[]>(`stays${param}`);
  const { busy, error, run } = useAction();
  const [walkIn, setWalkIn] = useState(false);
  const start = (b: Booking) => run(async () => go('check-in', b.draftId ?? (await api<{ id: number }>('POST', 'stays/from-booking', { bookingId: b.id })).id));
  // Начатые заселения без брони иначе негде продолжить
  const drafts = stays.data?.filter((s) => s.status === 'draft') ?? [];
  const living = stays.data?.filter((s) => s.status === 'checked_in') ?? [];
  return (
    <div className="stack">
      <div className="row">
        <input className="search" type="search" autoFocus value={text} onChange={(e) => setText(e.target.value)} aria-label="Поиск" placeholder="Фамилия, номер брони, телефон или номер комнаты" />
        <button className="primary" onClick={() => setWalkIn(!walkIn)} aria-expanded={walkIn}>Гость без брони</button>
      </div>
      <ErrorLine text={error || bookings.error || stays.error} />
      {walkIn && <WalkIn />}
      <section className="panel">
        <div className="row between"><h2>{q ? 'Найденные брони' : 'Заезды сегодня'}</h2>
          <button disabled={busy} onClick={() => run(() => api('POST', 'bookings/import'))}>Обновить брони</button></div>
        <div className="scroll"><table>
          <thead><tr><th>Гость</th><th>Бронь</th><th>Категория</th><th>Даты</th><th className="num">Стоимость</th><th /></tr></thead>
          <tbody>
            {bookings.data?.map((b) => (
              <tr key={b.id}><td><b>{b.guest}</b><div className="muted">{b.phone}</div></td><td>{b.number}</td><td>{b.category}</td>
                <td>{short(b.from)} – {short(b.to)}<div className="muted">{nightsText(nights(b.from, b.to))}</div></td><td className="num">{rub(b.total)}</td>
                <td className="num"><button className="primary" disabled={busy || !b.canCheckIn} onClick={() => start(b)}>{b.draftId ? 'Продолжить' : b.canCheckIn ? 'Заселить' : `Заезд ${short(b.from)}`}</button></td></tr>
            ))}
            {bookings.data?.length === 0 && <tr><td colSpan={6} className="muted">{q ? 'Брони не найдены. Можно оформить гостя без брони' : 'Все гости заселены'}</td></tr>}
          </tbody>
        </table></div>
      </section>
      {drafts.length > 0 && <Stays title="Заселение начато" rows={drafts} action="Продолжить" page="check-in" />}
      <Stays title="Живут сейчас" rows={living} action="Выселить" page="check-out" />
      <Export />
    </div>
  );
}

function Stays({ title, rows, action, page }: { title: string; rows: StayRow[]; action: string; page: string }) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      <div className="scroll"><table>
        <thead><tr><th>Номер</th><th>Гость</th><th>Категория</th><th>Выезд</th><th /></tr></thead>
        <tbody>
          {rows.map((s) => <tr key={s.id}><td><b>{s.room ?? 'не выбран'}</b></td><td>{s.guest}</td><td>{s.category}</td>
            <td>{date(s.to)}{s.status === 'checked_in' && s.to <= todayIso() && <span className="tag">{s.to < todayIso() ? 'просрочен' : 'сегодня'}</span>}</td>
            <td className="num"><button onClick={() => go(page, s.id)}>{action}</button></td></tr>)}
          {!rows.length && <tr><td colSpan={5} className="muted">Никого нет</td></tr>}
        </tbody>
      </table></div>
    </section>
  );
}

function WalkIn() {
  const categories = useLive<Category[]>('categories');
  const [categoryId, setCategory] = useState(''); const [to, setTo] = useState(todayIso(1)); const [payer, setPayer] = useState('');
  const id = categoryId || String(categories.data?.[0]?.id ?? '');
  const valid = to > todayIso();
  const options = useLive<Option[]>(id && valid ? `stays/options?categoryId=${id}&to=${to}` : null);
  const { busy, error, run } = useAction();
  const o = options.data?.find((x) => String(x.categoryId) === id);
  const count = valid ? nights(todayIso(), to) : 0;
  const start = (roomId: number) => run(async () => go('check-in', (await api<{ id: number }>('POST', 'stays/walk-in', { categoryId: Number(id), to, roomId, payer })).id));
  return (
    <section className="panel stack">
      <h2>Гость без брони</h2>
      <div className="row">
        <label>Категория<select value={id} onChange={(e) => setCategory(e.target.value)}>{categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}, {rub(c.price)} за ночь</option>)}</select></label>
        <label>Выезд<input type="date" min={todayIso(1)} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Организация, если платит она<input value={payer} maxLength={100} onChange={(e) => setPayer(e.target.value)} /></label>
      </div>
      {valid && o && (o.rooms.length
        ? <><p>{nightsText(count)}, всего <b>{rub(count * o.price)}</b>. Выберите номер:</p><div className="row">{o.rooms.map((r) => <button key={r.id} className="room" disabled={busy} onClick={() => start(r.id)}>{r.number}</button>)}</div></>
        : <p className="warn">{o.free < 1 ? 'Свободных номеров на эти даты нет: остальные обещаны по броням.' : 'Проверенных номеров сейчас нет.'} Предложите другую категорию или даты.</p>)}
      <ErrorLine text={error || options.error} />
    </section>
  );
}

interface Batch { id: number; from: string; to: string; createdAt: string; guests: number; user: string }
function Export() {
  const { data, reload, error: loadError } = useLive<{ waiting: number; files: Batch[] }>('export');
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget);
    run(async () => { await api('POST', 'export', { from: f.get('from'), to: f.get('to') }); await reload(); });
  };
  return (
    <section className="panel stack">
      <h2>Выгрузка для МВД</h2>
      <form className="row" onSubmit={submit}>
        <label>С<input type="date" name="from" defaultValue={todayIso(-1)} max={todayIso()} required /></label>
        <label>По<input type="date" name="to" defaultValue={todayIso()} max={todayIso()} required /></label>
        <button disabled={busy || !data?.waiting}>Собрать файл</button>
        <span className="muted">Ещё не выгружено проживаний: {data?.waiting ?? '…'}</span>
      </form>
      <ErrorLine text={error || loadError} />
      {data?.files.map((f) => <div key={f.id}><a href={`/api/export/${f.id}/file`} download>Файл № {f.id}: {short(f.from)} – {short(f.to)}</a> <span className="muted">гостей: {f.guests}, собрал(а) {f.user}</span></div>)}
    </section>
  );
}
