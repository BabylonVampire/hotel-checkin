// Час пик: десять сотрудников ищут брони и смотрят номера. Норма из дерева качества – ответ быстрее 2 секунд.
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = { vus: 10, duration: '30s', thresholds: { http_req_duration: ['p(95)<2000'], checks: ['rate==1'] } };
const BASE = __ENV.BASE || 'http://web';

export function setup() {
  const res = http.post(`${BASE}/api/login`, JSON.stringify({ login: 'admin', password: 'demo' }), { headers: { 'Content-Type': 'application/json' } });
  return { session: res.cookies.hotel_session[0].value };
}
export default function ({ session }) {
  const params = { cookies: { hotel_session: session } };
  check(http.get(`${BASE}/api/bookings?q=${encodeURIComponent('Гус')}`, params), { 'поиск брони': (r) => r.status === 200 });
  check(http.get(`${BASE}/api/rooms`, params), { 'список номеров': (r) => r.status === 200 });
  sleep(0.5);
}
