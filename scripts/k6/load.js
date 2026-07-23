// Sustained load test — plan §12 / PRD §7 target: 10K concurrent without
// degradation. The default stage profile ramps to 1,000 VUs over 10min and
// holds; bump up incrementally when running against the actual production
// cluster (the local stack on a single docker-compose pair caps out far
// earlier — this script is shaped for the cloud deploy).
//
//   k6 run -e BASE_URL=https://api.vestalyze.id scripts/k6/load.js
//
// Tuning knobs (env):
//   BASE_URL              — default http://localhost:4000
//   PEAK_VUS              — default 1000 (set 10000 against prod-sized infra)
//   RAMP_MINUTES          — default 10
//   HOLD_MINUTES          — default 10
//   TOKEN                 — optional bearer to exercise the auth budget
//
// Thresholds mirror PRD §7 NFRs:
//   - P95 request duration < 500ms
//   - error rate < 1%

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:4000';
const TOKEN = __ENV.TOKEN || '';
const PEAK_VUS = Number(__ENV.PEAK_VUS || 1000);
const RAMP_MINUTES = Number(__ENV.RAMP_MINUTES || 10);
const HOLD_MINUTES = Number(__ENV.HOLD_MINUTES || 10);

export const options = {
  scenarios: {
    sustained: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: `${RAMP_MINUTES}m`, target: PEAK_VUS },
        { duration: `${HOLD_MINUTES}m`, target: PEAK_VUS },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    'http_req_duration{group:::dashboard}': ['p(95)<700'], // tier joins
    'http_req_duration{group:::sectors}': ['p(95)<300'],
  },
};

const dashboardLatency = new Trend('dashboard_latency_ms', true);
const rateLimitedRate = new Rate('rate_limited_total');

function bearerHeaders() {
  return TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};
}

export default function () {
  group('sectors', () => {
    const r = http.get(`${BASE_URL}/api/v1/sectors`, { headers: bearerHeaders() });
    check(r, { 'sectors ok': (res) => res.status === 200 });
    rateLimitedRate.add(r.status === 429);
  });

  group('tickers list', () => {
    const r = http.get(`${BASE_URL}/api/v1/tickers?limit=20`, { headers: bearerHeaders() });
    check(r, { 'tickers ok': (res) => res.status === 200 || res.status === 429 });
    rateLimitedRate.add(r.status === 429);
  });

  if (TOKEN) {
    group('dashboard', () => {
      const r = http.get(`${BASE_URL}/api/v1/dashboard`, { headers: bearerHeaders() });
      check(r, { 'dashboard ok': (res) => res.status === 200 || res.status === 429 });
      dashboardLatency.add(r.timings.duration);
      rateLimitedRate.add(r.status === 429);
    });
  }

  sleep(Math.random() * 2);
}
