import http from 'k6/http';
import { check } from 'k6';
export const options = {
  scenarios: {
    catalogue: {
      executor: 'shared-iterations',
      vus: 5,
      iterations: 100,
      maxDuration: '60s',
    },
  },
  thresholds: {
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
    http_req_duration: ['p(95)<1000'],
  },
};
export default function () {
  const response = http.get(
    (__ENV.STAYS_ORIGIN || 'http://127.0.0.1:3000') + '/homes'
  );
  check(response, {
    'catalogue renders': (r) =>
      r.status === 200 && r.body.includes('Find a home'),
  });
}
