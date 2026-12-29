import { ReactNode } from 'react';
import { ROOM_STATUS, RoomStatus } from '../../shared/domain';

export const ErrorLine = ({ text }: { text: string }) => (text ? <p className="error" role="alert">{text}</p> : null);
export const Status = ({ s }: { s: RoomStatus }) => <span className={`status ${s}`}>{ROOM_STATUS[s]}</span>;

/** Шаг заселения: номер, название, отметка о готовности. */
export function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: ReactNode }) {
  return (
    <section className={`panel step ${done ? 'done' : ''}`}>
      <h2><span className="mark" aria-hidden>{done ? '✓' : n}</span>{title}{done && <span className="sr"> – готово</span>}</h2>
      <div className="stack">{children}</div>
    </section>
  );
}
