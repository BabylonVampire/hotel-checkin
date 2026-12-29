import { useState } from 'react';
import { api, date, nightsText, rub, Stay, useAction, useLive } from './api';
import { ErrorLine } from './ui';

// Экран 3. Выселение: сценарий D.

const TYPE = { pay: 'Оплата', hold: 'Депозит заблокирован', capture: 'Удержано из депозита', release: 'Блокировка снята', refund: 'Возврат' };

export default function CheckOut({ id }: { id: number }) {
  const { data: s, error: loadError, reload, setData } = useLive<Stay>(`stays/${id}`);
  const { busy, error, run } = useAction();
  const [amount, setAmount] = useState(''); const [fromDeposit, setFromDeposit] = useState(true);
  if (!s) return <ErrorLine text={loadError} />;
  const act = (path: string, body?: unknown) => run(async () => {
    try { setData(await api<Stay>('POST', `stays/${id}/${path}`, body)); } catch (e) { await reload(); throw e; }
  });
  if (s.status !== 'checked_in') {
    return <section className="panel stack result"><h1>{s.status === 'closed' ? `Гость выехал из номера ${s.room?.number}` : 'Гость не заселён'}</h1>
      {s.status === 'closed' && <p>Ключи отключены, номер передан в уборку. Всего оплачено {rub(s.money.paid)}.</p>}<a className="button primary" href="#/">К стойке</a></section>;
  }
  const { debt, deposit } = s.money;
  const captured = debt > 0 && fromDeposit ? Math.min(debt, deposit) : 0;
  const plan = [
    captured > 0 && `удержать из депозита ${rub(captured)}`, debt - captured > 0 && `списать с карты ${rub(debt - captured)}`,
    debt < 0 && `вернуть на карту ${rub(-debt)}`, deposit - captured > 0 && `снять блокировку ${rub(deposit - captured)}`,
    `отключить ключи: ${s.keys.filter((k) => !k.disabled).length}`, `отправить номер ${s.room?.number} в уборку`,
  ].filter(Boolean);
  return (
    <div className="checkin">
      <div className="stack">
        <h1>Выселение: номер {s.room?.number}</h1>
        <section className="panel stack"><h2>Счёт проживания</h2>
          <dl><dt>Гость</dt><dd>{s.guests.map((g) => g.name).join(', ')}</dd><dt>Даты</dt><dd>{date(s.from)} – {date(s.to)}, {nightsText(s.nights)}</dd>
            <dt>Проживание</dt><dd>{rub(s.total)}</dd><dt>Оплачено</dt><dd>{rub(s.money.paid)}</dd>
            <dt>{debt < 0 ? 'Отель должен гостю' : 'Гость должен'}</dt><dd><b>{rub(Math.abs(debt))}</b></dd><dt>Депозит</dt><dd>{rub(deposit)}</dd></dl>
          {s.early && <div className="row"><span>Гость уезжает раньше срока</span><button disabled={busy} onClick={() => act('shorten')}>Убрать неиспользованные ночи</button></div>}
          <form className="row" onSubmit={(e) => { e.preventDefault(); act('charge', { amount: Number(amount) }).then(() => setAmount('')); }}>
            <label className="inline">Порча имущества, ₽<input type="number" min={1} step={1} required value={amount} onChange={(e) => setAmount(e.target.value)} /></label><button disabled={busy}>Добавить в счёт</button></form>
        </section>
        <section className="panel"><h2>Операции терминала</h2>
          {s.payments.map((p) => <div key={p.id} className="row between"><span>{TYPE[p.type]} {p.status === 'declined' && <span className="warn">– отказ</span>} <span className="muted">{p.receipt}</span></span><b>{rub(p.amount)}</b></div>)}
        </section>
      </div>
      <aside className="panel stack"><h2>Что произойдёт</h2>
        {debt > 0 && deposit > 0 && <label className="check"><input type="checkbox" checked={fromDeposit} onChange={(e) => setFromDeposit(e.target.checked)} />Удержать долг из депозита</label>}
        <ul>{plan.map((p) => <li key={String(p)}>{p}</li>)}</ul>
        <button className="primary big" disabled={busy} onClick={() => act('check-out', { fromDeposit })}>Рассчитать и выселить</button>
        <ErrorLine text={error || loadError} /><a className="button" href="#/">Назад</a></aside>
    </div>
  );
}
