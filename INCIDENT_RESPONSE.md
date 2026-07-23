# Incident Response — vestalyze-api

This document defines the on-call workflow for `vestalyze-api`. Companion
docs: [ONCALL.md](ONCALL.md) (rotation + tooling) and
[SECURITY.md](SECURITY.md) (security review + OWASP checklist).

## Severity Matrix

| Sev | Definition | Response Time | Comms |
|---|---|---|---|
| **Sev 1** | Full outage or data loss in progress. `/healthz` 5xx, `/readyz` reports DB or Redis down, payment webhook 5xx storm, soft-deleted users still authenticatable, mass quota bypass. | ≤ 15 min ACK, status page within 30 min, ≤ 4h to mitigation | Internal #incidents Slack + status page + WhatsApp on-call group |
| **Sev 2** | Degraded experience for a tier or feature: market-data ingestor stuck, alert dispatcher >10min behind, SendGrid/FCM/Zenziva 5xx-ing, Sentry P95 > 1s | ≤ 30 min ACK, ≤ 8h to mitigation | #incidents Slack |
| **Sev 3** | Single endpoint slow, non-critical batch job failing, single user complaint that isn't reproducible | Next business day | Linear ticket |

The first responder OWNS the incident until handoff is explicit ("@you you have it"). Do not leave Sev 1 unattended.

## First 5 Minutes — Triage Loop

1. **Confirm scope.** Pull up Better Stack / Sentry. Is the error a single endpoint or every endpoint? Single user or all users?
2. **Probe health.** `curl https://api.vestalyze.id/healthz` and `/readyz`. If `/readyz` returns 503, note which check failed (`db` vs `redis`).
3. **Check recent deploys.** `gh run list --limit 5` — if a deploy landed in the last hour, that's the leading candidate.
4. **Page secondary if needed.** Sev 1 → escalate to backend lead and notify CTO.

If the platform is dead and you cannot reach the dashboards, follow the offline runbook (printout in the `incident-kit/` folder).

## Common Playbooks

### A. /readyz reports `db: false`

```sh
# Are connections exhausted?
psql "$DATABASE_URL" -c "select count(*) from pg_stat_activity where state != 'idle';"

# Check the Drizzle pool stats from one of the API logs
grep "pool" /var/log/vestalyze-api.log | tail -50
```

- If connections are pinned, restart one API replica at a time (rolling) so connections drain.
- If long-running queries, check `pg_stat_activity.query` for the culprit and consider `pg_cancel_backend(pid)`.

### B. /readyz reports `redis: false`

```sh
redis-cli -u "$REDIS_URL" ping        # expect PONG
redis-cli -u "$REDIS_URL" info clients
```

- The cache layer fails open (sectors/tickers fall back to the DB), but rate-limit also fails open — verify by tailing logs for `rate-limit redis check failed`. If failing open, the API is still serving traffic but unbounded.
- BullMQ workers require Redis — alerts and intraday ingestor stop until Redis returns.

### C. Payment webhook 5xx storm

Symptoms: Midtrans / Xendit dashboards show webhook failures; user reports they paid but stayed `free`.

```sh
# Have webhooks even been received?
grep "POST /api/v1/webhooks/" /var/log/vestalyze-api.log | tail -20

# Are signatures verifying?
grep "INVALID_SIGNATURE" /var/log/vestalyze-api.log | tail -20
```

- `INVALID_SIGNATURE` from Midtrans usually means `MIDTRANS_SERVER_KEY` was rotated but env wasn't redeployed.
- `x-callback-token` mismatch from Xendit means `XENDIT_CALLBACK_TOKEN` is stale.
- If the route returns 5xx for a settled payment, the subscription is left pending. Replay manually:
  ```sh
  curl -X POST https://api.vestalyze.id/api/v1/internal/jobs/subscription-renew/trigger \
    -H "X-Internal-Token: $INTERNAL_ADMIN_TOKEN"
  ```
- For a single stuck order, use the SQL playbook in `runbooks/payment-recovery.sql`.

### D. Alert dispatcher backlog

```sh
# BullMQ queue depth via redis-cli
redis-cli -u "$REDIS_URL" llen bull:alert.dispatch:wait

# Per-replica gate set on the right host?
grep ENABLE_ALERT_WORKERS /etc/vestalyze-api/env
```

- If queue depth keeps growing, bump `concurrency` in `src/workers/index.ts` (default 8) on the worker replica.
- If SendGrid/FCM/Zenziva is the bottleneck, dispatch fails open per channel — confirm via `alert_history.notification_status` for the failure mode.

### E. Market-data ingestor stuck

```sh
# Last successful tick
psql "$DATABASE_URL" -c "select max(updated_at) from latest_quotes;"

# Snapshot store activity
redis-cli -u "$REDIS_URL" --scan --pattern 'vestalyze:quote-snap:*' | head -5
```

- Outside market hours, the ingestor returns `skippedMarketClosed` — expected.
- During market hours, replay manually:
  ```sh
  curl -X POST https://api.vestalyze.id/api/v1/internal/jobs/intraday-ingest/trigger \
    -H "X-Internal-Token: $INTERNAL_ADMIN_TOKEN"
  ```
- If `MARKET_DATA_PROVIDER` was flipped to `ksei`/`rti` before the contract is signed, every fetch throws `awaiting vendor contract`. Revert to `dummy`.

### F. Mass quota bypass (suspected abuse)

Symptoms: a single user IP burns through their daily AI signal quota in seconds; rate-limit headers show normal counts.

```sh
# Top IPs by 429 count in the last hour
grep "RATE_LIMITED" /var/log/vestalyze-api.log | awk '{print $X}' | sort | uniq -c | sort -nr | head

# Top users by quota burn
redis-cli -u "$REDIS_URL" --scan --pattern 'vestalyze:quota:*' | head
```

- Tighten the per-IP budget temporarily: `RATE_LIMIT_UNAUTH_PER_MIN=20`, redeploy.
- For a single abusing user, set their plan to `free` and lower the daily quotas via `TIER_AI_SIGNAL_DAILY` overrides (requires a redeploy — there's no admin UI).

### G. UU PDP data export stuck

```sh
psql "$DATABASE_URL" -c "select status, count(*) from data_export_requests group by 1;"
```

- A row stuck in `processing` for more than 5 minutes usually means the worker died mid-assembly. Replay by enqueueing manually (`enqueueUserExport({requestId})` from a Node REPL or via a one-shot internal route — TBD).
- A `failed` row has the cause in `error`. If the cause is transient, mark it back to `pending` and re-enqueue.

## Post-Incident

Within 48h of resolution:

1. Open a Linear ticket tagged `incident:postmortem`.
2. Use the template at `incident-kit/postmortem-template.md`. Sections: Summary, Timeline, Root Cause, Impact, Action Items.
3. Action items must have an owner + due date. Track in the same Linear project.

A blameless culture is non-negotiable. The output is "what would have caught this earlier", not "who pushed it".

## Useful Commands

```sh
# Tail prod logs (Better Stack)
betterstack logs tail --source vestalyze-api

# Recent Sentry issues for this service
gh api repos/anthropics/sentry-issues --paginate | jq '.[] | select(.project=="vestalyze-api")'

# One-shot admin triggers (require INTERNAL_ADMIN_TOKEN)
curl -X POST $API_BASE/api/v1/internal/jobs/alert-evaluate/trigger     -H "X-Internal-Token: $T"
curl -X POST $API_BASE/api/v1/internal/jobs/intraday-ingest/trigger    -H "X-Internal-Token: $T"
curl -X POST $API_BASE/api/v1/internal/jobs/subscription-renew/trigger -H "X-Internal-Token: $T"
curl -X POST $API_BASE/api/v1/internal/jobs/user-hard-delete/trigger   -H "X-Internal-Token: $T"
```
