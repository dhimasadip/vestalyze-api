# On-Call — vestalyze-api

Companion to [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) and
[SECURITY.md](SECURITY.md). Describes rotation, tooling, and handoff.

## Rotation

- One engineer per week, Mon 10:00 WIB → Mon 10:00 WIB.
- Schedule lives in the team calendar under "Vestalyze On-Call". PagerDuty mirror at `vestalyze-api-oncall`.
- Backup is the engineer whose week is starting next. Page them only if the primary doesn't ACK in 15 min.
- Holidays in Indonesia (Idul Fitri, Natal, Kemerdekaan) — at least two engineers on-call.

## Pre-shift Checklist

Run the morning of your week:

- [ ] PagerDuty schedule shows you for the upcoming week
- [ ] You have prod access (`vestalyze-prod` role in the deploy console)
- [ ] You can log into Better Stack, Sentry, Midtrans dashboard, Xendit dashboard
- [ ] `INTERNAL_ADMIN_TOKEN` is in your password manager (rotated weekly by the previous on-call)
- [ ] Phone notifications enabled for PagerDuty
- [ ] Read the last week's incident log

## Tooling

| Need | Tool | URL |
|---|---|---|
| Error tracking | Sentry | https://sentry.io/organizations/vestalyze/ |
| Log search + uptime | Better Stack | https://logs.betterstack.com/ |
| Metrics | Better Stack | (same project) |
| Status page | Better Stack | https://status.vestalyze.id |
| Deploys | Railway | https://railway.app/project/vestalyze |
| Database | Drizzle Studio + psql | `pnpm db:studio` |
| Queue depth | redis-cli | `redis-cli -u $REDIS_URL llen bull:alert.dispatch:wait` |
| Payment provider | Midtrans dashboard | https://dashboard.midtrans.com/ |
| Payment fallback | Xendit dashboard | https://dashboard.xendit.co/ |

## Service Map

```
                          ┌─────────────────────┐
                          │  Frontend (Next 16) │
                          └──────────┬──────────┘
                                     │ JWT
            ┌────────────────────────┼──────────────────────────┐
            │                        │                          │
            ▼                        ▼                          ▼
     ┌────────────┐         ┌────────────────┐         ┌────────────────┐
     │  Fastify   │         │  Payment Webhk │         │  Internal API  │
     │  HTTP API  │         │  (no JWT)      │         │  X-Internal-Tk │
     └─────┬──────┘         └────────┬───────┘         └────────┬───────┘
           │                         │                          │
           ▼                         ▼                          ▼
     ┌──────────────────────────────────────────────────────────────────┐
     │                    Postgres 16 + TimescaleDB                     │
     │       Redis 7 (cache + queue + snapshot buckets + rate-lim)      │
     └──────────────────────────────────────────────────────────────────┘
           ▲                         ▲                          ▲
           │                         │                          │
     ┌─────┴────────┐       ┌────────┴──────────┐      ┌────────┴───────┐
     │ BullMQ:      │       │ BullMQ:           │      │ BullMQ:        │
     │ alert.eval   │       │ alert.dispatch    │      │ subs.renew     │
     │ alert.disp   │       │ market-data.intr  │      │ user.export    │
     │              │       │                   │      │ user.hard-del  │
     └──────────────┘       └───────────────────┘      └────────────────┘
```

Per-replica gates (default false; flip on the dedicated worker host only):

- `ENABLE_ALERT_WORKERS`
- `ENABLE_INTRADAY_INGESTOR`
- `ENABLE_SUBSCRIPTION_RENEW`
- `ENABLE_UU_PDP_WORKERS`

## Common Tasks (Non-Incident)

### Replay a missed cron tick

```sh
# Alert evaluator (60s cron)
curl -X POST $API/api/v1/internal/jobs/alert-evaluate/trigger -H "X-Internal-Token: $T"

# Intraday market-data ingest (60s cron)
curl -X POST $API/api/v1/internal/jobs/intraday-ingest/trigger -H "X-Internal-Token: $T"

# Subscription renew (24h cron)
curl -X POST $API/api/v1/internal/jobs/subscription-renew/trigger -H "X-Internal-Token: $T"

# UU PDP hard-delete sweep (6h cron)
curl -X POST $API/api/v1/internal/jobs/user-hard-delete/trigger -H "X-Internal-Token: $T"
```

### Pause the rate limiter (emergency only)

Set `RATE_LIMIT_ENABLED=false` and redeploy. Restore within 1 hour — the
system is designed to enforce, not run without.

### Pause UU PDP workers

Set `ENABLE_UU_PDP_WORKERS=false` on the worker host and redeploy. Soft-deleted
users will not be hard-deleted until the worker is restored — the grace
window is 30 days, so a short pause is safe.

### Database failover / restore

See `runbooks/db-failover.md` (in the secrets bucket). Do not run hot reads
against a restore-in-progress replica.

## Handoff

End of your week:

1. Post a handoff summary in #incidents:
   - Outstanding tickets you started but didn't finish
   - Anything weird you noticed but didn't have time to dig into
   - Active incident threads (link them)
2. Rotate `INTERNAL_ADMIN_TOKEN`: generate a new value, push to env, update the password manager, and notify the incoming on-call.
3. Verify the incoming on-call has Slack notifications on for #incidents.

## Escalation Tree

| Issue | First | Second |
|---|---|---|
| Backend bug | On-call (you) | Backend lead |
| Frontend bug | On-call (you) → ping FE lead | FE lead |
| Database / Postgres | On-call (you) → SRE Slack | SRE on-call |
| Payment provider | On-call (you) → Finance Slack | CFO |
| Legal / UU PDP / Kominfo | Immediately page Legal | CEO |
| Data breach | Sev 1 path + immediately page Legal + CEO | — |

Phone numbers in the on-call SOP doc (1Password vault `vestalyze-oncall`).
