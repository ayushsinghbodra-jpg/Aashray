// Ramping catalogue load: search, filters, listing detail, autocomplete, counts. 50 VUs max
// (free-tier friendly). Booking contention is covered by the replica-set integration tests, which
// need authenticated, verified sessions that a plain HTTP load script cannot create.
import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = {
  stages: [
    { duration: '15s', target: 10 },
    { duration: '30s', target: 50 },
    { duration: '30s', target: 50 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    'http_req_duration{kind:search}': ['p(95)<500'],
    'http_req_duration{kind:detail}': ['p(95)<500'],
  },
};
const base = __ENV.STAYS_ORIGIN || 'http://127.0.0.1:3000';
const towns = ['Goa, India', 'Jaipur, India', 'Kochi, India', 'Mysuru, India', 'Delhi, India'];
export function setup() {
  const page = http.get(base + '/homes').body;
  const ids = [...page.matchAll(/href="\/homes\/([a-f0-9]{24})/g)].map((m) => m[1]);
  return { ids: [...new Set(ids)] };
}
const pick = (a) => a[Math.floor(Math.random() * a.length)];
export default function (data) {
  const r = Math.random();
  let res;
  if (r < 0.3) res = http.get(base + '/homes', { tags: { kind: 'search' } });
  else if (r < 0.5) res = http.get(base + '/homes?location=' + encodeURIComponent(pick(towns)), { tags: { kind: 'search' } });
  else if (r < 0.65) res = http.get(base + '/homes?location=' + encodeURIComponent(pick(towns)) + '&sort=rating&minRating=4&numberOfGuests=2', { tags: { kind: 'search' } });
  else if (r < 0.75) res = http.get(base + '/homes?sort=best&maxPrice=6000', { tags: { kind: 'search' } });
  else if (r < 0.9 && data.ids.length) res = http.get(base + '/homes/' + pick(data.ids), { tags: { kind: 'detail' } });
  else if (r < 0.95) res = http.get(base + '/locations?q=' + pick(['Go', 'Ja', 'Ko', 'My']), { tags: { kind: 'autocomplete' } });
  else res = http.get(base + '/homes/count?location=' + encodeURIComponent(pick(towns)), { tags: { kind: 'count' } });
  check(res, { 'status 200': (x) => x.status === 200 });
  sleep(0.2 + Math.random() * 0.6);
}
