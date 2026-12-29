import { useState } from 'react';
import { api, rub, time, todayIso, useAction, useLive } from './api';
import { ErrorLine } from './ui';

// Служебный экран менеджера: остатки и проводки (часть 12), журнал доступа, эмулятор устройств.

interface Turn { account: string; opening: number; debit: number; credit: number; closing: number }
interface Posting { id: number; kind: string; credit: string | null; creditAn: string[]; debit: string | null; debitAn: string[]; qty: number; resource: string; occurredAt: string; user: { name: string } | null }
const DEVICE = { scanner: 'Сканер', terminal: 'Терминал', locks: 'Замки' } as const;

export default function Ledger() {
  const [from, setFrom] = useState(todayIso(-1)); const [to, setTo] = useState(todayIso()); const [account, setAccount] = useState('Проверенные');
  const l = useLive<{ rooms: Turn[]; money: Turn[]; check: { rooms: number; inLedger: number; wrong: string[] } }>(from && to ? `ledger?from=${from}&to=${to}` : null);
  const postings = useLive<Posting[]>(`ledger/postings?account=${encodeURIComponent(account)}`);
  const log = useLive<{ id: number; at: string; who: string; action: string; detail: string | null }[]>('access-log');
  const devices = useLive<Record<keyof typeof DEVICE, boolean>>('devices');
  const { busy, error, run } = useAction();
  const all = () => Promise.all([l.reload(), postings.reload(), log.reload(), devices.reload()]);
  const side = (name: string | null, an: string[]) => (name ? [name, ...an].join(': ') : 'Внешний мир');
  const table = (title: string, rows: Turn[] = [], f: (n: number) => string) => (
    <section className="panel"><h2>{title}</h2><div className="scroll"><table>
      <thead><tr><th>Счёт</th><th className="num">Входящий</th><th className="num">Дебет</th><th className="num">Кредит</th><th className="num">Исходящий</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.account}><td>{r.account === 'Внешний мир' ? r.account : <button className="link" onClick={() => setAccount(r.account)}>{r.account}</button>}</td>{[r.opening, r.debit, r.credit, r.closing].map((n, i) => <td key={i} className="num">{f(n)}</td>)}</tr>)}</tbody>
    </table></div></section>
  );
  return (
    <div className="stack">
      <div className="row"><h1>Учёт</h1><label className="inline">С<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="inline">По<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button disabled={busy} onClick={() => run(async () => { await api('POST', 'ledger/close-shift'); await all(); })}>Закрыть смену</button></div>
      <ErrorLine text={error || l.error || postings.error} />
      {l.data && <p className={l.data.check.wrong.length ? 'error' : 'ok'}>{l.data.check.wrong.length ? `Учёт не совпадает со статусом: ${l.data.check.wrong.join(', ')}` : `Учёт сходится: номеров ${l.data.check.rooms}, на счетах ${l.data.check.inLedger}`}</p>}
      {table('Номера, шт.', l.data?.rooms, String)}
      {table('Деньги гостя', l.data?.money, rub)}
      <section className="panel"><h2>Проводки по счёту «{account}»</h2><div className="scroll"><table>
        <thead><tr><th>Время</th><th>Проводка</th><th>Кредит</th><th>Дебет</th><th className="num">Кол-во</th><th>Кто</th></tr></thead>
        <tbody>{postings.data?.map((p) => <tr key={p.id}><td>{time(p.occurredAt)}</td><td>{p.kind}</td><td>{side(p.credit, p.creditAn)}</td><td>{side(p.debit, p.debitAn)}</td><td className="num">{p.resource === 'money' ? rub(p.qty) : p.qty}</td><td>{p.user?.name ?? 'система'}</td></tr>)}</tbody>
      </table></div></section>
      <section className="panel"><h2>Журнал доступа</h2>{log.data?.slice(0, 15).map((e) => <div key={e.id} className="row"><span className="muted">{time(e.at)}</span><span>{e.who}</span><span>{e.action}</span><span className="muted">{e.detail}</span></div>)}</section>
      {devices.data && <section className="panel stack"><h2>Демо</h2><p className="muted">Снимите галочку, чтобы показать сбой устройства.</p>
        <div className="row">{(Object.keys(DEVICE) as (keyof typeof DEVICE)[]).map((k) => <label key={k} className="check"><input type="checkbox" disabled={busy} checked={devices.data![k]} onChange={(e) => { const v = e.target.checked; run(async () => { await api('PUT', 'devices', { [k]: v }); await devices.reload(); }); }} />{DEVICE[k]}</label>)}
          <button className="danger" disabled={busy} onClick={() => confirm('Вернуть демо-данные к началу? Все заселения удалятся.') && run(async () => { await api('POST', 'demo/reset'); await all(); })}>Сбросить демо-данные</button></div></section>}
    </div>
  );
}
