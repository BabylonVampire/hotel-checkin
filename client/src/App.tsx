import { FormEvent, useEffect, useState } from 'react';
import { ROLE, Role } from '../../shared/domain';
import { api, useAction, User } from './api';
import CheckIn from './CheckIn';
import CheckOut from './CheckOut';
import Dashboard from './Dashboard';
import Desk from './Desk';
import Ledger from './Ledger';
import Rooms from './Rooms';
import { ErrorLine } from './ui';

const TABS: Record<Role, [hash: string, title: string][]> = {
  reception: [['#/', 'Стойка'], ['#/rooms', 'Номера']],
  housekeeper: [['#/', 'Номера']], supervisor: [['#/', 'Номера']],
  manager: [['#/', 'Картина дня'], ['#/ledger', 'Учёт и журнал']],
};

function useHash() {
  const [hash, set] = useState(location.hash || '#/');
  useEffect(() => { const f = () => { set(location.hash || '#/'); window.scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return hash;
}

function Screen({ user, hash }: { user: User; hash: string }) {
  const [, page, id] = hash.split('/');
  if (user.role === 'manager') return page === 'ledger' ? <Ledger /> : <Dashboard />;
  if (user.role !== 'reception' || page === 'rooms') return <Rooms role={user.role} />;
  if (page === 'check-in') return <CheckIn key={id} id={Number(id)} />;
  if (page === 'check-out') return <CheckOut key={id} id={Number(id)} />;
  return <Desk />;
}

function Login({ onDone }: { onDone: (u: User) => void }) {
  const { busy, error, run } = useAction();
  const [demo, setDemo] = useState(false);
  useEffect(() => { api<{ demo: boolean }>('GET', 'health').then((h) => setDemo(h.demo)).catch(() => {}); }, []);
  const enter = (login: unknown, password: unknown) => run(async () => { const u = await api<User>('POST', 'login', { login, password }); location.hash = '#/'; onDone(u); });
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); enter(f.get('login'), f.get('password')); };
  return (
    <main className="login">
      <h1>Заселение гостей</h1>
      <form className="panel stack" onSubmit={submit}>
        <label>Логин<input name="login" autoComplete="username" required autoFocus /></label>
        <label>Пароль<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="primary" disabled={busy}>Войти</button>
        <ErrorLine text={error} />
      </form>
      {demo && (
        <div className="stack">
          <span className="muted">Демо: войти как</span>
          <div className="row">{([['admin', 'reception'], ['maid', 'housekeeper'], ['senior', 'supervisor'], ['manager', 'manager']] as [string, Role][])
            .map(([login, role]) => <button key={login} disabled={busy} onClick={() => enter(login, 'demo')}>{ROLE[role]}</button>)}</div>
        </div>
      )}
    </main>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null | undefined>();
  const [online, setOnline] = useState(true);
  const hash = useHash();
  useEffect(() => {
    api<User>('GET', 'me').then(setUser).catch(() => setUser(null));
    const out = () => setUser(null);
    addEventListener('signed-out', out); return () => removeEventListener('signed-out', out);
  }, []);
  useEffect(() => {
    if (!user) return;
    const es = new EventSource('/api/events');
    const live = () => window.dispatchEvent(new Event('live'));
    es.onmessage = (e) => { if (e.data !== 'ping') live(); };
    es.onopen = () => { setOnline(true); live(); }; // после обрыва забираем пропущенное
    es.onerror = () => setOnline(false);
    return () => es.close();
  }, [user]);
  if (user === undefined) return null;
  if (!user) return <Login onDone={setUser} />;
  return (
    <>
      <header className="no-print">
        <strong>Заселение гостей</strong>
        <nav>{TABS[user.role].map(([h, title]) => <a key={h} href={h} aria-current={hash === h ? 'page' : undefined}>{title}</a>)}</nav>
        <span className="muted">{user.name}, {ROLE[user.role]}</span>
        <button onClick={() => api('POST', 'logout').finally(() => setUser(null))}>Выйти</button>
      </header>
      {!online && <p className="offline no-print" role="status">Нет связи с сервером. Статусы на экране могли устареть</p>}
      <main><Screen user={user} hash={hash} /></main>
    </>
  );
}
