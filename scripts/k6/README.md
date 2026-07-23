# k6 Load Tests

Plan §12 / PRD §7 verification harness. Two scripts:

- [smoke.js](smoke.js) — sanity check, 1 VU × 10 iterations. Run before any
  deploy as a CI smoke gate.
- [load.js](load.js) — ramping-VU sustained load shaped for PRD's 10K
  concurrent target. Defaults to 1K VUs locally; bump `PEAK_VUS=10000` against
  prod-sized infra only.

## Install

```sh
brew install k6   # macOS
# or: docker pull grafana/k6
```

## Run

```sh
# local smoke (assumes `pnpm dev` is running on :4000)
k6 run scripts/k6/smoke.js

# sustained load — local
k6 run scripts/k6/load.js

# sustained load — staging, authenticated
k6 run -e BASE_URL=https://api-staging.vestalyze.id \
       -e TOKEN="$(cat .access-token)" \
       -e PEAK_VUS=2000 \
       scripts/k6/load.js
```

## Thresholds

Both scripts assert on PRD §7 NFRs:

- `http_req_duration` P95 < 500ms (300ms for sectors, 700ms for dashboard)
- `http_req_failed` rate < 1%

Custom metric `rate_limited_total` surfaces the share of 429s — if non-zero
under expected traffic, either bump the per-IP budget (env
`RATE_LIMIT_UNAUTH_PER_MIN` / `RATE_LIMIT_AUTH_PER_MIN`) or check that the
auth header is being attached.

## CI Integration

Add to the deploy pipeline post-rollout:

```yaml
- name: k6 smoke
  run: k6 run --quiet scripts/k6/smoke.js
  env:
    BASE_URL: ${{ env.STAGING_URL }}
```
