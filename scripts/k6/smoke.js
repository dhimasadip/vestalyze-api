// Smoke test — verifies the API is up and the rate limiter headers are
// stamped. Run before any sustained load: 1 VU, 10 iterations.
//
//   k6 run scripts/k6/smoke.js
//
// Env overrides:
//   BASE_URL — default http://localhost:4000

import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 1,
  iterations: 10,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'], // PRD §7 — P95 < 500ms
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';

export default function () {
  const health = http.get(`${BASE_URL}/healthz`);
  check(health, {
    'healthz 200': (r) => r.status === 200,
    'healthz body shape': (r) => r.json('status') === 'ok',
  });

  const sectors = http.get(`${BASE_URL}/api/v1/sectors`);
  check(sectors, {
    'sectors 200': (r) => r.status === 200,
    'sectors rate-limit headers present': (r) =>
      r.headers['X-Ratelimit-Limit'] !== undefined || r.headers['X-RateLimit-Limit'] !== undefined,
  });

  sleep(1);
}
