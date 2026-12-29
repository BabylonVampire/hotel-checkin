import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { api, Card, date, nightsText, Option, rub, Stay, time, useAction, useLive } from './api';
import { ErrorLine, Step } from './ui';

// Экран 2. Заселение: сценарии A и B целиком, от документа до ключа.

const EMPTY = { lastName: '', firstName: '', middleName: '', birthDate: '', citizenship: 'Россия', docSeries: '', docNumber: '' };
type Doc = typeof EMPTY;
const FIELDS: [keyof Doc, string, boolean][] = [['lastName', 'Фамилия', true], ['firstName', 'Имя', true], ['middleName', 'Отчество', false], ['birthDate', 'Дата рождения', true], ['citizenship', 'Гражданство', true], ['docSeries', 'Серия', false], ['docNumber', 'Номер документа', true]];

export default function CheckIn({ id }: { id: number }) {
  const { data: s, error: loadError, reload, setData } = useLive<Stay>(`stays/${id}`);
  const options = useLive<Option[]>(s?.status === 'draft' ? `stays/${id}/rooms` : null);
  const { busy, error, run } = useAction();
  const [doc, setDoc] = useState<Doc | null>(null); const [scanned, setScanned] = useState(false);
  const [card, setCard] = useState<Card | null>(null); const [deposit, setDeposit] = useState('3000');
  useEffect(() => { if (card) { window.print(); setCard(null); } }, [card]);
  if (!s) return <ErrorLine text={loadError} />;

  const act = (path: string, body?: unknown) => run(async () => {
    try { setData(await api<Stay>('POST', `stays/${id}/${path}`, body)); } catch (e) { await reload(); throw e; }
  });
  const scan = () => run(async () => {
    try { setDoc(await api<Doc>('POST', 'documents/scan', { stayId: id })); setScanned(true); } catch (e) { setDoc(EMPTY); setScanned(false); throw e; }
  });
  const save = (e: FormEvent) => { e.preventDefault(); run(async () => { await api('POST', `stays/${id}/guests`, { ...doc, scanned }); setDoc(null); await reload(); }); };
  const guest = (fn: () => Promise<unknown>) => run(async () => { await fn(); await reload(); });

  if (s.status === 'cancelled') return <Result title="Заселение отменено" text="Деньги возвращены, депозит снят, номер свободен." />;
  if (s.status !== 'draft') {
    return (
      <Result title={s.status === 'closed' ? 'Гость уже выехал' : `Гость заселён в номер ${s.room?.number}`}>
        {s.keys.map((k) => <p key={k.code}>Ключ <b>{k.code}</b> {k.disabled ? 'отключён' : `действует до ${time(k.validUntil)}`}</p>)}
        {s.status === 'checked_in' && <button disabled={busy} onClick={() => act('key')}>Записать ещё один ключ</button>}
        <ErrorLine text={error} />
      </Result>
    );
  }
  const c = s.conditions; const own = options.data?.[0];
  const declined = s.payments.filter((p) => p.status === 'declined').at(-1);
  const due = s.money.charged ? s.money.debt : s.total;
  return (
    <>
      <div className="checkin no-print">
        <div className="stack">
          <h1>Заселение: {s.bookingGuest ?? s.guests[0]?.name ?? 'гость без брони'}</h1>
          <Step n={1} title="Документы гостей" done={c.documents}>
            {s.guests.map((g) => (
              <div key={g.id} className="row between"><span><b>{g.name}</b> <span className="muted">{g.isMain ? 'основной' : 'сопровождающий'}, документ {g.document}{g.scanned ? '' : ', введён вручную'}</span></span>
                <button disabled={busy} onClick={() => guest(() => api('DELETE', `stays/${id}/guests/${g.id}`))}>Удалить</button></div>
            ))}
            {doc ? (
              <form className="stack" onSubmit={save}>
                <p className="muted">{scanned ? 'Данные со сканера. Сверьте с документом' : 'Введите данные вручную'}</p>
                <div className="fields">{FIELDS.map(([k, label, required]) => <label key={k}>{label}<input type={k === 'birthDate' ? 'date' : 'text'} required={required} maxLength={60} value={doc[k]} onChange={(e) => setDoc({ ...doc, [k]: e.target.value })} /></label>)}</div>
                <div className="row"><button className="primary" disabled={busy}>Сохранить</button><button type="button" onClick={() => setDoc(null)}>Отмена</button></div>
              </form>
            ) : (
              <div className="row"><button className={c.documents ? '' : 'primary'} disabled={busy} onClick={scan}>{c.documents ? 'Сканировать сопровождающего' : 'Сканировать паспорт'}</button>
                <button disabled={busy} onClick={() => { setDoc(EMPTY); setScanned(false); }}>Ввести вручную</button></div>
            )}
          </Step>
          <Step n={2} title="Регистрационная карта" done={c.cards}>
            {!s.guests.length && <p className="muted">Сначала внесите документ</p>}
            {s.guests.map((g) => (
              <div key={g.id} className="row between"><span>{g.name}</span>
                {g.signed ? <span className="ok">подписана</span> : <span className="row">
                  <button disabled={busy} onClick={() => guest(async () => setCard(await api<Card>('POST', `guests/${g.id}/card`)))}>{g.printed ? 'Печатать ещё раз' : 'Печатать'}</button>
                  <button className="primary" disabled={busy || !g.printed} onClick={() => guest(() => api('POST', `guests/${g.id}/sign`))}>Гость подписал</button></span>}</div>
            ))}
          </Step>
          <Step n={3} title="Номер" done={c.room}>
            {s.room && !c.room && <p className="warn">Номер {s.room.number} больше не готов. Выберите другой</p>}
            {own && !own.rooms.length && (
              <p className="warn">Готовых номеров «{own.category}» нет: ждут проверки {own.clean}, в уборке {own.cleaning}, грязных {own.dirty}. Можно подождать, номер появится здесь сам, или предложить категорию выше.</p>
            )}
            {options.data?.filter((o) => !o.upgrade || !own?.rooms.length || s.room?.category === o.category).map((o) => o.rooms.length > 0 && (
              <div key={o.categoryId} className="row"><span className="cat">{o.category}{o.upgrade && <span className="muted"> апгрейд без доплаты</span>}</span>
                {o.rooms.map((r) => <button key={r.id} className="room" aria-pressed={s.room?.id === r.id} disabled={busy} onClick={() => act('room', { roomId: r.id })}>{r.number}</button>)}</div>
            ))}
            <ErrorLine text={options.error} />
          </Step>
          <Step n={4} title="Оплата или депозит" done={c.guarantee}>
            {s.money.paid > 0 && <p>Оплачено <b>{rub(s.money.paid)}</b></p>}
            {s.money.deposit > 0 && <p>Депозит заблокирован: <b>{rub(s.money.deposit)}</b></p>}
            {declined && !c.guarantee && <p className="warn">{declined.receipt}</p>}
            <div className="row">
              {due > 0 && <button className={c.guarantee ? '' : 'primary'} disabled={busy} onClick={() => act('pay')}>Оплатить {rub(due)}</button>}
              {!s.money.deposit && <><label className="inline">Депозит, ₽<input type="number" min={1} step={1} value={deposit} onChange={(e) => setDeposit(e.target.value)} /></label>
                <button disabled={busy || !(Number(deposit) > 0)} onClick={() => act('deposit', { amount: Number(deposit) })}>Заблокировать</button></>}
            </div>
          </Step>
        </div>
        <aside className="panel stack">
          <h2>Проживание</h2>
          <dl>
            <dt>Бронь</dt><dd>{s.booking ?? 'без брони'}</dd><dt>Категория</dt><dd>{s.category}</dd>
            <dt>Даты</dt><dd>{date(s.from)} – {date(s.to)}, {nightsText(s.nights)}</dd><dt>Стоимость</dt><dd>{rub(s.total)}</dd>
            {s.payer && <><dt>Платит</dt><dd>{s.payer}</dd></>}<dt>Номер</dt><dd>{s.room?.number ?? 'не выбран'}</dd>
          </dl>
          {s.missing.length > 0 && <div><p className="muted">Осталось:</p><ul>{s.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
          <button className="primary big" disabled={busy || s.missing.length > 0} onClick={() => act('check-in')}>Выдать ключ</button>
          <ErrorLine text={error || loadError} />
          <a className="button" href="#/">Отложить</a>
          <button className="danger" disabled={busy} onClick={() => confirm('Отменить заселение? Оплата вернётся на карту, депозит будет снят.') && act('cancel')}>Отменить заселение</button>
        </aside>
      </div>
      {card && <PrintCard c={card} />}
    </>
  );
}

function Result({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return <section className="panel stack result"><h1>{title}</h1>{text && <p>{text}</p>}{children}<a className="button primary" href="#/">К стойке</a></section>;
}

function PrintCard({ c }: { c: Card }) {
  const rows = [['Гость', c.name], ['Дата рождения', date(c.birthDate)], ['Гражданство', c.citizenship], ['Документ', c.document], ['Категория', c.category], ['Номер', c.room ?? '__________'], ['Заезд', `${date(c.from)}, 14:00`], ['Выезд', `${date(c.to)}, 12:00`]];
  return (
    <div className="print">
      <h1>Регистрационная карта гостя</h1><p>Проживание № {c.stayId}</p>
      <table><tbody>{rows.map(([k, v]) => <tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      <p>Данные верны, с правилами проживания и обработкой персональных данных согласен(на).</p>
      <p className="sign">Подпись ____________________ Дата ____________</p>
    </div>
  );
}
