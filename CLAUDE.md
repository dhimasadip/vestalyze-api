# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository Status

**Phases 0–5, Phase 9, Phase 10, Phase 11, and Phase 12 are complete.** The full plan lives in [buatkan-implementasi-plan-backend-imperative-ritchie.md](buatkan-implementasi-plan-backend-imperative-ritchie.md) (Bahasa Indonesia, 12 phases). Read that plan before doing anything substantive; it is the source of truth for architecture and sequencing.

**Phase 0 — Bootstrap.** Fastify 5 factory ([src/app.ts](src/app.ts)), env validation via zod ([src/config/env.ts](src/config/env.ts)), Drizzle + node-postgres pool ([src/db/client.ts](src/db/client.ts)), ioredis client ([src/services/redis.ts](src/services/redis.ts)), cors/helmet/sentry/openapi plugins, `/healthz` + `/readyz` ([src/modules/health/routes.ts](src/modules/health/routes.ts)), Docker Compose with TimescaleDB + Redis, Dockerfile, fly.toml (region `jkt`), CI workflow.

**Phase 1 — Auth & Identity.** 6 schemas under [src/db/schema/](src/db/schema/) (users, oauth_accounts, refresh_tokens, email_verifications, password_resets, audit_log) + first migration in [src/db/migrations/](src/db/migrations/). Auth service in [src/modules/auth/service.ts](src/modules/auth/service.ts) covers register, login (with optional TOTP), refresh with **family-wide reuse-detection** (reusing a revoked token revokes the whole family), logout, `me`, email verification, password reset/forgot, MFA setup/verify/disable. Routes wired under `/api/v1/auth/*` ([src/modules/auth/routes.ts](src/modules/auth/routes.ts)) via TypeBox + `@fastify/type-provider-typebox` for body type inference. Access JWT (HS256, 15min) signed by `jose`, refresh tokens opaque 32-byte tokens stored as SHA-256, MFA TOTP via `otplib` with AES-256-GCM envelope encryption ([src/services/crypto.ts](src/services/crypto.ts)). Auth plugin ([src/plugins/auth.ts](src/plugins/auth.ts)) extracts JWT from `Authorization: Bearer` or `vestalyze_session` cookie. Audit log records every auth event.

**Phase 2 — Market Reference Data.** 5 new schemas (sectors, tickers, ohlcv, latest_quotes, news_articles) in [src/db/schema/](src/db/schema/) plus migration [0001_brave_maginty.sql](src/db/migrations/0001_brave_maginty.sql) which **converts `ohlcv` into a weekly-chunked TimescaleDB hypertable** with a 30-day compression policy (hand-appended to the drizzle-kit output). Indexes: BRIN on `(ticker, ts)`, GIN on `news_articles.related_tickers`. `MarketDataAdapter` interface ([src/services/market-data/adapter.ts](src/services/market-data/adapter.ts)) with a deterministic `DummyAdapter` ([src/services/market-data/dummy-adapter.ts](src/services/market-data/dummy-adapter.ts)) that replays seeded data — until the IDX vendor contract lands (plan §10 Phase 10), all callers use `marketData` from [src/services/market-data/index.ts](src/services/market-data/index.ts). Redis cache wrapper ([src/services/cache.ts](src/services/cache.ts)) used by sectors + ticker list (15min TTL) and detail (60s TTL). `GET /api/v1/sectors`, `GET /api/v1/tickers` (search/cursor-paginate), `GET /api/v1/tickers/:ticker` (with sector + latest quote join). Seed script [scripts/seed-tickers.ts](scripts/seed-tickers.ts) (`pnpm db:seed`) inserts 11 IDX-IC sectors + ~30 LQ45 tickers and optionally backfills 90 days of OHLCV via DummyAdapter (`SEED_OHLCV_DAYS` to tune). Shared utilities: [src/utils/http-error.ts](src/utils/http-error.ts) (canonical envelope errors), [src/utils/cursor.ts](src/utils/cursor.ts) (opaque base64 cursors).

**Phase 3 — Dashboard, Analisa, Screener, Comparison.** 4 placeholder schemas added so Phase 3 joins compile before Phase 6/7 populate them: `screener_presets` (Phase 3, real data), `valuation_cache`, `financial_health_scores`, `ai_signals` (all nullable until later phases) — see migration [0002_chubby_robbie_robertson.sql](src/db/migrations/0002_chubby_robbie_robertson.sql). Tier infrastructure: [src/utils/tier-limits.ts](src/utils/tier-limits.ts) mirrors `apps/web/src/lib/constants.ts` (comparison/watchlist/formula/alert/daily-quota limits per plan); [src/utils/delay-shift.ts](src/utils/delay-shift.ts) exports `applyQuoteDelay(quote, plan)` and the `DelayedQuoteView` shape carrying `delaySeconds` + `isDelayed` flags — for now the live row is returned and `delaySeconds` is just surfaced; the actual `now − 15min` lookup against Redis snapshot buckets lands in Phase 10 when the real-time ingestor exists. New modules under `/api/v1`: **`GET /dashboard`** ([src/modules/dashboard/](src/modules/dashboard/)) — auth-gated; computes market breadth (gainers/losers/unchanged from `latest_quotes`), sector performance via `avg(change_percent)` joined to `sectors`, top 5 gainers + losers, latest 5 AI signals, latest 8 news headlines. **`GET /tickers/:ticker`** now joins `valuation_cache` + latest `financial_health_scores` row and returns the delayed quote view. **`GET /tickers/:ticker/candles?timeframe=1H|1D|1W|1M|YTD|1Y`** ([src/modules/tickers/candles.ts](src/modules/tickers/candles.ts)) — TimescaleDB `time_bucket` with `first/last/max/min/sum` aggregates; per-timeframe windowing and intervals. **`POST /screener`** + `GET/POST/DELETE /screener/presets` ([src/modules/screener/](src/modules/screener/)) — JSON filter payload (sectors, per/pbv/price/changePercent/mktCap ranges), 6 sort fields, keyset cursor on `(sortValue, ticker)`, preset CRUD scoped per `userId`. **`POST /comparison`** ([src/modules/comparison/](src/modules/comparison/)) — tier-gated via `TIER_COMPARISON_LIMITS` (free=2, pro=5, enterprise=10), three presets (`generic`, `banking`, `insurance`) defined in [presets.ts](src/modules/comparison/presets.ts) selecting metric subsets across quote/valuation/health sources. All authed routes pull `request.user.plan` via the existing auth plugin and pass it to `applyQuoteDelay` so the FE staleness banner has real numbers.

**Phase 4 — User Data (Watchlists, Formulas, Alerts, Insights).** 7 new schemas in [src/db/schema/](src/db/schema/): `watchlists` + `watchlist_tickers` (composite PK), `formulas` (with `formula_category` and `formula_output_format` enums; `userId` nullable so public/built-in formulas can live alongside user formulas), `alerts` + `alert_history` (with `alert_condition` enum: above/below/touches; `channels` text[]), `push_tokens` (Phase 9 register endpoint pre-stages this), and a `fundamentals` placeholder (subset of plan §5.2 columns) so the formula engine has a real schema to resolve fundamental variables against — see migration [0003_chilly_the_initiative.sql](src/db/migrations/0003_chilly_the_initiative.sql). **Formula engine** ([src/utils/formula-engine.ts](src/utils/formula-engine.ts)) is recursive-descent with explicit PEMDAS (additive → multiplicative → power → unary → primary), right-associative `^`, functions `SQRT/POWER/ABS/MIN/MAX/AVG/IF/LOG/EXP`, hard guards (≤500 char expression, ≤50 AST depth), and **strict null propagation per PRD F-09** — any unresolved variable surfaces in `missing[]` and the value is `null`. `buildResolver({quote, valuation, fundamental})` exposes the 20-variable catalog (`Price/ChangePercent/Volume/MktCap/PER/PBV/.../EPS/NetIncome/...`) and `FORMULA_VARIABLES` powers `GET /formulas/variables`. **Tier-gate plugin** ([src/plugins/tier-gate.ts](src/plugins/tier-gate.ts)) decorates `app.requireTier(min)` for plan ordering; count-based limit checks (`TIER_WATCHLIST_LIMITS`, `TIER_FORMULA_LIMITS`, `TIER_ALERT_LIMITS`) are inline in each service. **New routes under `/api/v1`:** watchlists CRUD + add/remove ticker ([src/modules/watchlists/](src/modules/watchlists/)), formulas CRUD + `GET /formulas/variables` + `POST /formulas/:id/test {ticker}` (compiles on every mutation, evaluates against the resolver and returns `{value, missing, reason}`) ([src/modules/formulas/](src/modules/formulas/)), alerts CRUD with **PATCH partial payload** per PRD F-04 + channel-tier validation + `GET /alerts/history` ([src/modules/alerts/](src/modules/alerts/)), `GET /insights?ticker=` reading the latest 30 `ai_signals` rows ([src/modules/insights/](src/modules/insights/)).

**Known Phase 4 gaps (deferred):**
- `ai_signals` table is empty until Phase 6 worker runs — `/insights` returns `{ history: [], latest: null }` for every ticker meanwhile.
- `fundamentals` is empty until Phase 7 parser populates it — `POST /formulas/:id/test` will return `value: null` + `missing: [...]` for any formula that references fundamental variables.
- Watchlist + alert payloads currently surface the live `latest_quotes` row via `applyQuoteDelay` (only `delaySeconds` is annotated). Real point-in-time lookup remains a Phase 10 deliverable.
- Built-in public formulas (Graham Number, Piotroski Score, Z-Score Altman, NCAV per plan §9) are not seeded — `formulas.userId IS NULL` rows can be inserted manually or via a Phase 5 seed extension.
- Integration tests against real Postgres still pending.

**Phase 9 — Notifications & Alert Evaluator.** Two BullMQ workers backed by the existing ioredis connection (via [src/services/queue.ts](src/services/queue.ts), `bullmq` 5.x):

- **`alert.evaluate`** ([src/workers/alert-evaluator.ts](src/workers/alert-evaluator.ts)) — single-flight repeatable job that ticks every `ALERT_EVAL_INTERVAL_MS` (default 60s). One scan joins `alerts.isActive = true` with `latest_quotes` in a single round-trip; `conditionMatches` enforces PRD F-04 semantics (above ≥, below ≤, touches within a 0.25% band). Matches are filtered against `alert_history.triggeredAt` within `ALERT_DEDUP_MINUTES` (default 60min) to honor the anti-spam guard. Surviving matches enqueue `alert.dispatch` jobs with a stable `jobId = alertId:triggeredAt` so two evaluator ticks racing on the same alert in the same minute can't double-fire. Every scanned alert (matched or not) gets `lastEvaluatedAt` stamped so the FE can render scan freshness. Outside Mon–Fri 09:00–15:30 WIB the tick returns a `skippedMarketClosed` no-op (guard at [src/utils/wib.ts](src/utils/wib.ts), togglable via `ALERT_RESPECT_MARKET_HOURS=false`).
- **`alert.dispatch`** ([src/workers/alert-dispatcher.ts](src/workers/alert-dispatcher.ts)) — concurrency-8 worker. For each channel in `channels[]`, calls the matching adapter, captures the per-channel outcome in a `notification_status` jsonb, and writes one `alert_history` row with `delivered_channels` listing channels that succeeded. SMS re-checks `users.plan === 'enterprise'` on the read side so an after-the-fact plan downgrade can't smuggle SMS through. Per-channel errors are recorded, never thrown — the job always commits an audit row.

**Three notification adapters** under `src/services/{email,push,sms}/`:
- **Email — SendGrid** ([src/services/email/sendgrid.ts](src/services/email/sendgrid.ts)) — direct `fetch` against `https://api.sendgrid.com/v3/mail/send`. No `@sendgrid/mail` dep; keeps the bundle slim. Console adapter is the fallback when `SENDGRID_API_KEY` is unset.
- **Push — FCM HTTP v1** ([src/services/push/fcm.ts](src/services/push/fcm.ts)) — signs an OAuth2 JWT assertion via `jose` (already a Phase 1 dep) and exchanges it for an access token cached for ~55min. Dev shortcut: set `FCM_ACCESS_TOKEN` directly (refresh externally with `gcloud auth print-access-token`). HTTP v1 sends one token per request (no multicast endpoint) — the adapter fans out in parallel.
- **SMS — Zenziva** ([src/services/sms/zenziva.ts](src/services/sms/zenziva.ts)) — POSTs to the Zenziva reguler endpoint. `normalizeIndonesianMsisdn` rejects anything that isn't a recognizable 628… mobile number (no accidental international sends).

**Push-token registration** ([src/modules/me/](src/modules/me/)) — `POST /api/v1/me/push-tokens` upserts on `UNIQUE(userId, fcmToken)` (idempotent re-register from the FE service worker); `GET` lists tokens; `DELETE /api/v1/me/push-tokens/:id` removes one. Auth-gated like the rest of `/me`.

**Admin trigger** ([src/modules/internal/routes.ts](src/modules/internal/routes.ts)) — `POST /api/v1/internal/jobs/alert-evaluate/trigger` with `X-Internal-Token` header runs one synchronous evaluator pass for incident replay (skipped-market-closed flag still applies; bypass via env). Returns the `EvaluatorSummary` shape `{ scanned, matched, dispatched, skippedDedup, skippedMarketClosed, errors, durationMs }`.

**Worker lifecycle** ([src/workers/index.ts](src/workers/index.ts) + [src/server.ts](src/server.ts)) — `startAlertWorkers()` is called on boot only when `ENABLE_ALERT_WORKERS=true`. The graceful shutdown handler closes workers and queues before the DB pool. Tests build the Fastify app without spinning up workers (queues are only registered inside `startAlertWorkers`), so no Redis is required for `pnpm test`.

### Known Phase 9 gaps (deliberate)

- **`ENABLE_ALERT_WORKERS` defaults to false.** Production deploy must set it true on the worker node(s); HTTP-only replicas leave it off to avoid running multiple cron tickers and duplicating dispatches.
- **No phone-number column on `users` yet.** SMS dispatch records a `no_phone` skip until Phase 2 Bulan 6 lands a verified phone field (PRD F-22).
- **No live integration test against Redis.** Workers, queue scheduler, and adapters are mocked in vitest. A smoke test against a real local Redis + SendGrid sandbox is in the deploy checklist.
- **FCM uses one-request-per-token.** HTTP v1 doesn't expose a multicast endpoint, so a user with N devices = N requests. Acceptable while average device count is small; if push-fanout latency becomes a concern, batch via topics or fall back to the deprecated legacy multicast API.
- **Pricing/quota controls live in the adapters themselves**, not in `ai_usage_log`. Email + SMS spend has to be monitored via SendGrid / Zenziva dashboards until a unified usage table arrives.

**Phase 10 — Market Data Vendor Integration.** The MarketDataAdapter contract from Phase 2 is now selected at boot by `MARKET_DATA_PROVIDER` (one of `dummy` | `ksei` | `rti`) via [src/services/market-data/factory.ts](src/services/market-data/factory.ts). [src/services/market-data/ksei-adapter.ts](src/services/market-data/ksei-adapter.ts) and [src/services/market-data/rti-adapter.ts](src/services/market-data/rti-adapter.ts) ship as scaffolds — constructor validates `MARKET_DATA_ENDPOINT` + `MARKET_DATA_API_KEY`, every method throws a labelled `"awaiting vendor contract (plan §10 Phase 10)"` error so a misconfigured deploy fails fast. Dummy stays the default.

**Tier delay is now real, not annotated.** [src/services/market-data/snapshots.ts](src/services/market-data/snapshots.ts) maintains one Redis ZSET per ticker at `vestalyze:quote-snap:<TICKER>` — score=epoch-ms, member=`QuoteSnapshot` JSON. Each push evicts via `ZREMRANGEBYSCORE` past `SNAPSHOT_RETENTION_SECONDS` (20min — covers the free-tier 15min window with headroom) and refreshes the key TTL. [src/utils/delay-shift.ts](src/utils/delay-shift.ts) `applyQuoteDelay` now accepts an optional `snapshot` and `loadDelayedQuoteSnapshots(tickers, plan, store)` batch-fetches the as-of buckets in one pipelined Redis call (`ZREVRANGEBYSCORE … LIMIT 0 1`). When the lookup hits, the response carries the historical row + `source: 'snapshot'`; on miss it falls back to the live `latest_quotes` row + `source: 'live'`. Enterprise (`delaySeconds: 0`) skips the lookup entirely. All five quote-bearing services — dashboard, tickers (detail), watchlists, screener, comparison — pre-fetch the snapshot batch once per response, so the per-row cost is a `Map.get` not a Redis hop. The `DelayedQuoteView` Typebox schema gained `source: 'snapshot' | 'live'` in every route file.

**`market-data.intraday` BullMQ worker** ([src/workers/intraday-ingestor.ts](src/workers/intraday-ingestor.ts)) — single-flight cron via `scheduleIntradayIngestorRepeat`, default interval `INTRADAY_INGESTOR_INTERVAL_MS=60000`. One tick: load active tickers → fan out adapter `fetchQuote` at concurrency 16 → upsert `latest_quotes` per ticker → `pushMany` the successful batch into the snapshot ZSETs. Outside Mon–Fri 09:00–15:30 WIB the tick returns `skippedMarketClosed`; toggle via `INTRADAY_RESPECT_MARKET_HOURS=false`. Snapshot push failures are recorded (errors++) but don't roll back the DB write — live reads still work while free/pro tiers serve the previous bucket until the next tick. Per-ticker fetch failures are counted, never thrown — the batch always commits. Returned `IntradayIngestorSummary` shape: `{ scanned, upserted, bucketed, errors, skippedMarketClosed, durationMs, adapter }`.

**Per-replica gate.** `ENABLE_INTRADAY_INGESTOR` defaults to false; only the dedicated worker node should turn it on. HTTP replicas leave it off so the cron isn't fanned out N times. Boot wiring lives in [src/workers/index.ts](src/workers/index.ts) `startIntradayIngestor()`, called from [src/server.ts](src/server.ts) alongside `startAlertWorkers()`. Admin replay: `POST /api/v1/internal/jobs/intraday-ingest/trigger` with `X-Internal-Token` runs one synchronous tick and returns the summary.

### Known Phase 10 gaps (deliberate)

- **`KseiAdapter` / `RtiAdapter` are scaffolds.** Real REST + WebSocket wiring lands once the IDX vendor contract is signed (plan §2 K-6). Until then, `MARKET_DATA_PROVIDER=dummy` is the only working setting — production must not flip the env var without first implementing `fetchQuote` / `fetchOhlcv` / `subscribeStream`.
- **No live `subscribeStream` path.** The plan §10 latency target (≤60s push for Enterprise) is met today via the 60s REST poll. When the vendor contract includes a stream feed, swap the poll for `subscribeStream(tickers, onTick → push snapshot)`.
- **Cache layer is not invalidated on snapshot push.** Ticker detail caches for 60s. For free tier this is fine (15min delay >> 60s). For pro tier (5min delay) a worst-case stale read is 60s old; acceptable for now. If shortened, propagate snapshot pushes into a cache invalidation event.
- **Drizzle DB write is not in the snapshot test.** [tests/market-data/intraday-ingestor.test.ts](tests/market-data/intraday-ingestor.test.ts) mocks `db/client` and asserts the snapshot-store side. The actual `latest_quotes` upsert is covered by integration tests once a Postgres testcontainer harness exists.
- **No live Redis integration test.** Snapshot store unit tests use the in-memory store; the Redis path is exercised at runtime only. Add a smoke test against a real local Redis to the deploy checklist alongside Phase 9.

**Phase 11 — Subscriptions & Payments.** Two new schemas in [src/db/schema/](src/db/schema/): `subscriptions` (with `subscription_status` enum `trial|active|grace|cancelled|expired` + `billing_cycle` enum `monthly|yearly`) and `payment_transactions` (with `payment_provider` enum `midtrans|xendit` + `payment_status` enum covering Midtrans's notification vocabulary; `order_id` is `UNIQUE` so webhook replays land on the same row) — migration [0004_dapper_subscriptions.sql](src/db/migrations/0004_dapper_subscriptions.sql). Tier pricing constants in [src/utils/tier-limits.ts](src/utils/tier-limits.ts) — `TIER_PRICING_IDR.pro = {monthly: 99_000, yearly: 990_000}`, `enterprise = {monthly: 499_000, yearly: 4_990_000}`.

**Payment adapter contract** ([src/services/payments/types.ts](src/services/payments/types.ts)) — `createCheckout(input) → CheckoutSession {token, redirectUrl, providerReference}` + `verifyAndParseWebhook(rawBody, headers) → NormalisedWebhookEvent {orderId, status, grossAmount, providerReference, raw}`. Selected at boot via [src/services/payments/index.ts](src/services/payments/index.ts) (`PAYMENT_PROVIDER` env: `midtrans` | `xendit` | `dummy`, default `dummy`).

- **Midtrans Snap** ([src/services/payments/midtrans.ts](src/services/payments/midtrans.ts)) — direct `fetch` to `/snap/v1/transactions` (no `midtrans-client` dep). `verifyAndParseWebhook` checks `signature_key === SHA512(order_id + status_code + gross_amount + server_key)` per Midtrans docs and rejects with `401 INVALID_SIGNATURE` on mismatch. `mapMidtransStatus` treats `capture` as settled only when `fraud_status === 'accept'`. Sandbox vs production host switched by `MIDTRANS_IS_PRODUCTION`.
- **Xendit Invoice** ([src/services/payments/xendit.ts](src/services/payments/xendit.ts)) — `/v2/invoices` POST; webhook auth is the `x-callback-token` header (no signed payload). `mapXenditStatus` collapses `PAID`/`SETTLED` to `settlement`. Same shape as Midtrans for drop-in fallback.
- **Dummy** ([src/services/payments/dummy.ts](src/services/payments/dummy.ts)) — dev/test only; `verifyAndParseWebhook` trusts a body shaped `{orderId, status, grossAmount}` so the FE can complete the flow without a real provider.

**Subscriptions service** ([src/modules/subscriptions/service.ts](src/modules/subscriptions/service.ts)) holds three responsibilities:
- `createCheckout(userId, {plan, cycle})` — looks up user, computes `priceFor(plan, cycle)`, generates `vstly-<plan>-<cycle>-<uuid>` orderId, calls the active adapter, persists a pending `payment_transactions` row with `rawPayload = {sessionToken, plan, cycle}` so the webhook handler can recover the intended plan + cycle later.
- `applyPaymentEvent({orderId, status, ...})` — webhook idempotency anchored on `orderId`. Reads the original `rawPayload.plan/cycle` BEFORE overwriting `rawPayload` with `{...checkoutMeta, providerNotification: input.raw}` so the metadata isn't clobbered. On settle: expires every other non-terminal row for the user, inserts a new `active` `subscriptions` row with `currentPeriodEnd = addPeriod(now, cycle)`, bumps `users.plan` + writes a `subscription.settled` audit row. Replayed identical-status webhooks short-circuit; a stray `pending` after `settlement` does not regress the row.
- `cancelSubscription(userId)` — sets the latest non-terminal row to `cancelled` + `cancelledAt = now`. The user keeps access until `currentPeriodEnd`; the renew worker downgrades them then.
- `runSubscriptionRenew(now, graceHours)` — plan §11 state machine cron. `active` past period end → `grace`; `grace` past `period end + graceHours` → `expired` + downgrade `users.plan` to `free`; `cancelled` past period end → `expired` + downgrade. Every transition writes an audit row.

**Routes** ([src/modules/subscriptions/routes.ts](src/modules/subscriptions/routes.ts)) under `/api/v1`:
- `GET /subscriptions/me` (auth) — current row or `null` if free
- `POST /subscriptions/checkout {plan, cycle}` (auth) — returns `{orderId, amountIdr, provider, token, redirectUrl}`
- `POST /subscriptions/cancel` (auth)
- `POST /webhooks/midtrans` — bypasses JWT; signature-verified
- `POST /webhooks/xendit` — bypasses JWT; `x-callback-token`-verified

**`subscription.renew` BullMQ worker** ([src/workers/subscription-renew.ts](src/workers/subscription-renew.ts)) — thin wrapper around `runSubscriptionRenew` so cron + queue infra stays decoupled from the state-machine logic (mirrors `alert-evaluator.ts` ↔ alerts service). Default tick `SUBSCRIPTION_RENEW_INTERVAL_MS = 24h`, `SUBSCRIPTION_GRACE_HOURS = 72`. Per-replica gate `ENABLE_SUBSCRIPTION_RENEW=false` so only one worker node runs the daily tick. Admin replay: `POST /api/v1/internal/jobs/subscription-renew/trigger` with `X-Internal-Token`.

### Known Phase 11 gaps (deliberate)

- **Midtrans recurring API is not wired.** The renew worker rolls subs into `grace` then `expired`; it does not auto-recharge the saved payment token. Re-subscribe goes back through `/subscriptions/checkout`. The Midtrans recurring API is a Phase 11 follow-up — when wired, `runSubscriptionRenew` should attempt a recharge for `active`→`grace` transitions before falling through to the downgrade path.
- **No idempotent webhook delivery acknowledgement.** Webhook returns `200` with `{alreadyProcessed, status}`. Providers expect 2xx within ~5s; the DB write is bounded, but if the renew + audit insert ever exceeds that, move to "ack first, then process" with a `webhook_events` log table.
- **`xendit` callback token is the only auth on the Xendit webhook.** Production deployments should additionally restrict ingress to Xendit's published IP ranges at the LB/proxy layer.
- **No SSO between Snap token and Midtrans recurring subscription id.** `subscriptions.midtransSubscriptionId` exists but is never populated. Add the recurring-subscription create call once Snap settlement triggers Phase 11 follow-up.
- **`SUBSCRIPTION_RENEW_INTERVAL_MS` is interval-based, not cron-style.** Plan §8.1 specifies "harian 02:00 WIB"; today the tick is "every 24h since boot". A wall-clock cron (BullMQ Pro / node-cron) lands in Phase 12 hardening.
- **No live integration test against Postgres or a real Midtrans sandbox.** State-machine tests use an in-memory db stub keyed off Drizzle's table-name symbol. A real-DB smoke test (testcontainers) is on the Phase 12 checklist alongside the alert dispatcher one.
- **Tier downgrade does not retroactively prune over-limit data.** A user dropping from `pro` back to `free` keeps their 5 watchlists; tier-gate only blocks future creations. Defer retroactive enforcement (or surface a "tier exceeded" banner) to product input.

**Phase 12 — Hardening, Observability, Compliance.** Three pillars: per-IP / per-user throttling, log + error drain, UU PDP §7 endpoints.

**Per-IP rate limit.** [src/plugins/rate-limit.ts](src/plugins/rate-limit.ts) runs in `onRequest` and increments a Redis fixed-window bucket keyed by `vestalyze:rl:ip:<ip>:<windowStartMin>`. Default budgets per plan §7: unauth=60/min (`RATE_LIMIT_UNAUTH_PER_MIN`), auth=600/min (`RATE_LIMIT_AUTH_PER_MIN`). Bearer-header presence flips the budget (the JWT is **not** decoded — the cost of verify-fail-and-retry is bounded by the same throttle). Response stamps `X-RateLimit-Limit/Remaining/Reset`; on exceed, 429 with `Retry-After`. Fail-open if Redis is unavailable so a momentary Redis hiccup doesn't 500 the request — the warning lands in logs. Exempt prefixes: `/healthz`, `/readyz`, `/api/v1/webhooks/*` (providers expect 2xx without throttling).

**Per-user daily quota.** [src/services/quota.ts](src/services/quota.ts) — `consumeQuota(userId, plan, key)` increments a Redis bucket keyed `vestalyze:quota:<key>:<userId>:<wibDayStamp>` with a TTL that's `secondsUntilNextWibMidnight()` (00:00 Asia/Jakarta, not UTC — plan §3.4). Two keys today: `ai-signal` and `ticker-analysis`, budgets from `TIER_AI_SIGNAL_DAILY` / `TIER_TICKER_ANALYSIS_DAILY`. Helpers: `peekQuota` (read-only), `enforceQuota` (throws `429 QUOTA_EXCEEDED` on exhaustion). Surfaced to the FE via `GET /api/v1/me/usage`. The two AI-signal and ticker-analysis enforcement points belong to Phase 6 (AI worker) and a future "request fresh analysis" route respectively — the infrastructure ships now so those phases plug in without new infra.

**Better Stack log drain.** [src/services/logging/betterstack.ts](src/services/logging/betterstack.ts) is a hand-rolled Pino-compatible writable that buffers (≤100 lines / 256KB / 2s) and POSTs to the configured ingest URL as NDJSON-in-array. Activated when `BETTERSTACK_SOURCE_TOKEN` is set; runs as a parallel multistream sink alongside stdout. Fails open — a 5xx from Better Stack drops the batch and logs to console. Flushed on app shutdown.

**UU PDP §7 — Data Export.** [src/db/schema/data-export-requests.ts](src/db/schema/data-export-requests.ts) tracks per-user export requests through `pending → processing → ready/failed/expired`. Migration [0005_glassy_compliance.sql](src/db/migrations/0005_glassy_compliance.sql) adds the table + `users.deletedAt` index. Routes ([src/modules/me/routes.ts](src/modules/me/routes.ts)):
- `POST /api/v1/me/exports` (auth) — creates row, enqueues `user.export` job, returns 202. Throttle: returns the existing in-flight request if one exists rather than fanning out a second bundle.
- `GET /api/v1/me/exports` and `GET /api/v1/me/exports/:id` — poll endpoints.
- `GET /api/v1/me/exports/:id/download` — streams the assembled JSON (inline `payload` jsonb for MVP) or 302-redirects to `storage_url` when S3 is wired. Returns `409 EXPORT_NOT_READY` if assembly is still in progress, `410 EXPORT_EXPIRED` past the 7-day TTL (`DATA_EXPORT_DOWNLOAD_TTL_HOURS`).

The bundle assembly ([src/modules/compliance/service.ts](src/modules/compliance/service.ts) `fulfillDataExport`) gathers: user row (passwordHash + mfaSecretEncrypted redacted), subscriptions, payments (signature_key/card fields redacted), watchlists, formulas, alerts, push tokens (fcmToken redacted). Audit row written on every state transition.

**UU PDP §7 — Right to Erasure.** `DELETE /api/v1/me` (auth) → `requestErasure()` stamps `users.deletedAt = now()`, revokes every refresh token, writes an audit row. The auth plugin ([src/plugins/auth.ts](src/plugins/auth.ts)) was extended with a DB lookup on every authed request — a soft-deleted user is rejected even with an unexpired access token (the 15-min TTL alone wasn't enough). Lookup fail-open on DB unavailable. The `user.hard-delete` cron sweeps users where `deletedAt < now - ERASURE_HARD_DELETE_AFTER_DAYS` (default 30) and CASCADE-deletes the user row; audit rows survive (7-year retention per PRD).

**BullMQ workers** ([src/workers/user-export.ts](src/workers/user-export.ts), [src/workers/user-hard-delete.ts](src/workers/user-hard-delete.ts)) ride the same per-replica gate pattern as Phase 9/10/11: `ENABLE_UU_PDP_WORKERS=false` default; flip on the dedicated worker host. Sweep interval `UU_PDP_SWEEP_INTERVAL_MS` (default 6h). Boot wiring lives in [src/workers/index.ts](src/workers/index.ts) `startUuPdpWorkers()`.

**Admin trigger** ([src/modules/internal/routes.ts](src/modules/internal/routes.ts)) — `POST /api/v1/internal/jobs/user-hard-delete/trigger` with `X-Internal-Token` runs one synchronous sweep for incident replay.

**Load tests + runbooks.** [scripts/k6/](scripts/k6/) ships `smoke.js` (1 VU × 10 iters) and `load.js` (ramping VUs to PEAK_VUS / hold / ramp down) with PRD §7 thresholds (P95 < 500ms, error rate < 1%). [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) defines Sev 1/2/3 + per-symptom playbooks (DB down, Redis down, payment webhook storm, alert backlog, market-data stall, quota bypass, export stuck). [ONCALL.md](ONCALL.md) covers rotation, tooling, pre-shift checklist, escalation tree. [SECURITY.md](SECURITY.md) walks the OWASP Top 10 posture, secrets rotation matrix, dependency audit policy, threat model, and reporting path (`security@vestalyze.id`).

### Known Phase 12 gaps (deliberate)

- **The fixed-window rate-limit briefly allows ~2x the nominal rate at window boundaries.** Acceptable trade-off vs sliding-window's per-request cost at the 10K concurrent target. Sliding-window with a Redis sorted set is a future optimisation if abuse patterns warrant it.
- **`RATE_LIMIT_TRUST_PROXY` is false by default.** Production deploys behind Railway/Fly must flip it on, or all rate limits collapse onto the LB's IP. Document in the deploy checklist.
- **Quota enforcement points are not wired to existing routes.** `consumeQuota`/`enforceQuota` exist as infrastructure; the AI-signal endpoint lands in Phase 6 (Python worker) and a "request fresh analysis" endpoint hasn't been spec'd. `/me/usage` returns the current counter state regardless.
- **No fail-closed mode for rate-limit on Redis outage.** Plan trade-off: a Redis blip must not 500 every request. Mitigation if abuse is sustained while Redis is down: temporarily set `RATE_LIMIT_ENABLED=false` and lean on the LB-level limit (which exists at the Railway/Fly layer).
- **Better Stack drain is single-threaded in the main process.** A POST hang would block the buffer flush task; the timer is `unref`-ed so it doesn't keep the event loop alive at shutdown. If batch latency starts mattering, move to a Pino transport in a worker thread.
- **Data export is stored inline in `data_export_requests.payload`.** S3 wiring (signed URL → email) is the plan §12 target shape; MVP stores JSON in Postgres because S3 credentials aren't provisioned yet. Schema includes `storage_url` for the future. Per-user payload ≥ 10MB is a reason to flip to S3 immediately.
- **No email notification on export ready.** The FE polls `GET /me/exports/:id`. Add the SendGrid send in `fulfillDataExport` once the email template ships.
- **Hard-delete sweep does not unsubscribe the user from external services first.** A user with active Midtrans recurring (when wired in Phase 11 follow-up) needs the recurring subscription cancelled before the row is purged. Add the cancel call to `runHardDeleteSweep` once recurring is live.
- **Auth plugin's deletedAt check is a per-request DB hit.** One indexed PK lookup is cheap, but at 600 req/min/user the cost adds up. If it becomes hot, cache the deletedAt result in Redis with a 60s TTL.
- **k6 load tests are scaffolded but not run on PR.** CI integration is a follow-up — the scripts live in `scripts/k6/` so the on-call can run them ad-hoc against staging. See [scripts/k6/README.md](scripts/k6/README.md).
- **No external pentest yet.** Deferred until post-launch; tracked in the SECURITY.md cadence section.

**Phase 5 — Frontend Cutover.** `apps/web` no longer ships `mockServices` or the email-base64 `auth-mock` cookie. Everything goes through vestalyze-api over a thin Next.js proxy layer.

**FE repo:** `/home/dhimasadip/coding/vestalyze/apps/web` (Next.js 16 + React 19). Read its [README.md](../vestalyze/apps/web/README.md) for the cutover-specific operational notes.

**Three layers wired:**
- **Server components** (`app/(app)/dashboard/page.tsx`, `app/(app)/analisa/[ticker]/page.tsx`, `app/(app)/layout.tsx`, `app/(app)/pengaturan/page.tsx`) call `lib/server/backend.ts` — a tiny `backendFetch<T>(path)` helper that lifts the `vestalyze_session` cookie to `Authorization: Bearer <token>` and unwraps the `{data}` envelope. `backendFetchOrNull<T>` returns null on 404 (used for ticker-not-found).
- **Browser fetches** call `/api/<group>` exactly as before, but the route handler is now a thin proxy via `lib/server/proxy.ts`. Path translations live per route file (e.g. `/api/analisa/[ticker]` → `/api/v1/tickers/[ticker]`; `DELETE /api/screener/presets?id=…` → `DELETE /api/v1/screener/presets/{id}`). The proxy streams the body + preserves the BE envelope verbatim and only translates auth (cookie → Bearer header).
- **Auth** (`app/api/auth/{login,register,logout}/route.ts`) proxies to `/api/v1/auth/*` and stamps real cookies via `lib/server/session.ts` — `vestalyze_session` (access JWT, ~15min, HttpOnly+SameSite=Lax) and `vestalyze_refresh` (refresh token, ~30d, HttpOnly+SameSite=Strict).

**Session shape change:** the FE used to encode the user email in base64 inside the cookie. Post-cutover that cookie carries an HS256 JWT signed by vestalyze-api. The FE middleware ([apps/web/middleware.ts](../vestalyze/apps/web/middleware.ts)) still only does a cookie-presence check — the backend re-verifies the JWT on every authed request and rejects soft-deleted users via the Phase 12 `users.deletedAt` lookup. The FE never gets a copy of `JWT_SECRET`.

**Seed data kept for SSG:** the static reference dataset (tickers, sectors, glossary terms) used by `app/sitemap.ts` and the marketing pages (`saham/[ticker]`, `sektor/[sectorId]`, `glosarium/*`) moved from `server/mock/datasets.ts` to `apps/web/lib/seed-data.ts` so SSG doesn't hard-depend on the backend being reachable at build time. The CRUD-style `mockServices` facade and the `auth-mock.ts` module are gone. Switching marketing pages to `backendFetch` with `revalidateSeconds: 3600` is a future polish.

**FE env (in `apps/web/.env.local`):**
- `VESTALYZE_API_BASE_URL` — backend host (server-only; not exposed to the client bundle). Default `http://localhost:4000`.
- `NEXT_PUBLIC_APP_URL` — public FE URL for OG metadata + sitemap.

**E2E smoke test** ([apps/web/e2e/smoke.spec.ts](../vestalyze/apps/web/e2e/smoke.spec.ts)) — Playwright scaffold covers register → login → dashboard → analisa BBCA → watchlist → logout per plan §10 Phase 5. Install Playwright (`pnpm add -D @playwright/test`) + `pnpm exec playwright install chromium` once before the first run.

### Known Phase 5 gaps (deliberate)

- **`/api/v1/tickers/[ticker]` doesn't fully match the FE `StockAnalysis` shape.** BE returns ticker row + valuation_cache + financial_health; FE expects extras (`formulaResults`, `candles`, richer technicals). Bridge by either extending the BE response or adding a transform in `lib/server/proxy.ts`. Today the FE renders partial data and may show empty sections (Phase 6 + Phase 7 also fill in some of these — AI signals + fundamentals).
- **Marketing SSG still uses seed data.** Glossary has no BE endpoint; `saham/[ticker]` and `sektor/[sectorId]` could move to `backendFetch` with revalidate-3600 once we trust BE reachability from the build environment.
- **No automatic refresh-token rotation in the FE.** A BE 401 surfaces as a toast and the user re-logs in. Add a `lib/api/client.ts` interceptor that calls `POST /api/auth/refresh` + retries once if this becomes a UX pain.
- **MFA flow not wired in the FE.** The login proxy surfaces `{ mfa: { required: true } }` if the BE asks for an OTP, but the FE form doesn't prompt for it. Wire a second-step OTP input once MFA gets product priority.
- **Playwright test selectors are best-guess.** The `Tambah/Simpan/Keluar` button names match the current FE copy; if the design system swaps labels, the smoke test needs updating. Run against the real FE before declaring it green.
- **No `/api/v1/auth/me` round-trip on session restore.** The FE decodes the access JWT to surface `sub` + `plan` + `email` for SSR rendering; richer user fields (e.g. `preferredTicker`) require an explicit call. Acceptable trade-off — the JWT is small and refreshes every 15min.

Next up is Phase 6 (AI Insights Pipeline — Python `vestalyze-worker` repo with the Claude Haiku daily signal job).

The companion frontend lives at `/home/dhimasadip/coding/vestalyze/apps/web` (Next.js 16 with mock API routes). The PRD is at `/home/dhimasadip/coding/vestalyze/Vestalyze_PRD_v1.1.md`.

## What This Service Is

`vestalyze-api` is one of **two backend repos** that together replace the frontend's `mockServices`:

1. **`vestalyze-api`** (this repo) — Fastify 5 + Node 22 + Drizzle ORM. Serves the 17 existing FE endpoints plus auth/subscriptions/me additions. BullMQ workers for alert evaluation, dispatch, subscription renewal, rate-limit reset.
2. **`vestalyze-worker`** (separate repo) — Python 3.12 + FastAPI + APScheduler. Owns AI signal generation (Claude Haiku 4.5), fundamental PDF parsing, financial health scoring, news ingestion, market-data EOD/intraday jobs.

Both share Postgres 16 (+ TimescaleDB extension for OHLCV) and Redis 7. Region: Jakarta (Railway primary).

## Non-Obvious Architectural Decisions

These are deviations or constraints that aren't discoverable from code alone — read the plan §2 for full justification:

- **Self-hosted JWT auth, NOT Supabase** (deviates from PRD §5.1 F-14). Argon2id passwords, jose JWT, refresh-token rotation with `family_id` reuse-detection (any reuse of a revoked token revokes the entire family). MFA secrets stored encrypted via KMS envelope.
- **API contract is frozen** by the existing frontend. The 17 FE route groups under `apps/web/src/app/api/**` are the contract; backward compatibility is mandatory. Only `NEXT_PUBLIC_API_BASE_URL` should change at cutover.
- **Response envelope** is non-negotiable: success `{ data: <payload> }`, error `{ error: { code, message, fields? } }`. Pagination via opaque base64 cursor.
- **Tier limits live in two places by design** — mirror of `apps/web/src/lib/constants.ts`. Justified by repo separation; enforce parity via contract test.
- **Quote delay is tier-aware in the response layer**, not in storage: Free = `now − 15min`, Pro = `now − 5min`, Enterprise = live. Redis maintains rolling snapshot buckets per ticker.
- **Vendor market-data is a partial blocker** for production. Phase 10 has shipped the wiring (factory, ingestor, snapshot buckets, point-in-time delay-shift); `KseiAdapter` and `RtiAdapter` are scaffolds that throw until the IDX vendor contract is signed. Until then, `MARKET_DATA_PROVIDER=dummy` (the default) keeps everything running on `DummyAdapter` replaying seeded data. Adapter interface (`MarketDataAdapter`) decouples this — do not bypass it.
- **i18n: Bahasa Indonesia only.** Error messages in id-ID, dates in `Asia/Jakarta`. Rate-limit buckets reset at 00:00 WIB (not UTC).
- **AI signal pipeline runs in Python**, not Node. Prompt caching anchors system + fundamentals blocks for ~90% cost reduction across the ~700-ticker daily batch (target: complete before 08:30 WIB).
- **TimescaleDB hypertable on `ohlcv`** — chunk by week, compress after 30 days. Candle endpoints use `time_bucket(timeframe, ts)`.
- **UU PDP compliance is in scope**: data export (async, ZIP→S3 signed URL→email, 7-day expiry), right to erasure (soft delete + 30-day hard delete cron), 7-year audit retention for auth/payment events.
- **Notification adapters fail open, not closed.** A SendGrid 429 or FCM auth error never aborts the dispatch job — the failure lands in `alert_history.notification_status` as `{status: 'failed', error: '...'}` and the next channel still tries. The audit row is mandatory; user-visible delivery is best-effort.
- **`ENABLE_ALERT_WORKERS` is a per-replica gate.** The BullMQ tick is single-flight via repeatable `jobId`, but the worker process itself must not run on every HTTP replica or every replica will fan out the same dispatch. Set true only on dedicated worker nodes.
- **No `@sendgrid/mail` / `firebase-admin` / `midtrans-client`.** All three adapters use `fetch` directly (and `jose` for the FCM OAuth2 JWT) to keep `node_modules` slim. Trade-off accepted; revisit if any provider drops their REST API surface.
- **Payment webhooks bypass JWT.** Provider auth is signature-based (Midtrans `signature_key = SHA512(order_id + status_code + gross_amount + server_key)`) or token-based (Xendit `x-callback-token` header). The Fastify route bypasses `app.authenticate`; the adapter throws `401 INVALID_SIGNATURE` on a bad signature/token.
- **`order_id` is the webhook idempotency key.** `payment_transactions.order_id` is `UNIQUE`; replayed webhooks either no-op (identical status) or move the state forward. A late `pending` notification arriving after `settlement` is explicitly suppressed.
- **Subscription state machine is in-process, not in BullMQ.** The renew worker is a thin wrapper around `runSubscriptionRenew(now, graceHours)`. Tests exercise the state machine directly; the queue exists only for the per-replica gate + cron-style scheduling.
- **Rate-limit + Better Stack drain are hand-rolled, not packaged.** Same trade-off as the notification adapters — `@fastify/rate-limit` and `@logtail/pino` would each add transitive deps for ~80 lines of code we control. The rate-limit plugin fails open if Redis is unavailable; the Better Stack drain drops batches on POST failure. Both log the failure mode and never 500 the caller.
- **Soft-delete is enforced at auth, not at every query.** Adding `deletedAt IS NULL` to every per-user SELECT is brittle. Instead the auth plugin does one indexed PK lookup per authed request and refuses if `users.deletedAt` is set — a soft-deleted user's existing access token becomes useless within milliseconds rather than at the 15-min TTL.

## Planned Repo Layout

When scaffolding, follow plan §4. Two-tier module pattern: `src/modules/<domain>/` contains routes + service + repo per domain (`auth`, `dashboard`, `tickers`, `screener`, `comparison`, `formulas`, `watchlists`, `alerts`, `insights`, `sectors`, `subscriptions`, `me`). Cross-cutting infra in `src/services/` (redis, queue, email, push, sms, payments, market-data, ai). Fastify plugins in `src/plugins/` (auth, rate-limit, tier-gate, openapi).

Domain types in `src/types/domain.ts` mirror `apps/web/src/types/domain.ts` 1:1.

## Implementation Order

The plan defines 12 phases over ~10 weeks (§10). **Do not skip ahead** — later phases depend on earlier infra (e.g., alert evaluator in Phase 9 needs `latest_quotes` from Phase 2 and tier-gate from Phase 4). Phase 5 is the frontend cutover; everything before it must be API-compatible with mockServices.

Phase 10 (vendor market data) runs **parallel** from week 1 (RFP/contracting) but implementation waits for the contract.

## Commands

Package manager is **pnpm 9** (corepack-enabled). Node 22 LTS is required (`.nvmrc` pins it).

```
pnpm install              # install deps
pnpm dev                  # tsx watch src/server.ts (Fastify on PORT, default 4000)
pnpm build                # tsup bundle → dist/server.js (ESM, node22 target)
pnpm start                # node dist/server.js (production)
pnpm typecheck            # tsc --noEmit
pnpm lint                 # eslint .
pnpm format               # prettier --write .
pnpm format:check         # CI-style check
pnpm test                 # vitest run (single pass)
pnpm test:watch           # vitest in watch mode
pnpm db:generate          # drizzle-kit generate (after schema edit)
pnpm db:migrate           # apply pending migrations
pnpm db:push              # push schema (dev only)
pnpm db:studio            # drizzle studio
pnpm db:seed              # scripts/seed-tickers.ts — 11 sectors + ~30 LQ45 tickers + 90d OHLCV
docker compose up -d      # Postgres+TimescaleDB on :5432, Redis on :6379
```

Seed knobs: `SEED_OHLCV_DAYS=0 pnpm db:seed` skips OHLCV backfill (default 90 days).

Run a single test file: `pnpm vitest run tests/health.test.ts`. Run by name: `pnpm vitest run -t 'readyz'`.

Local dev: copy `.env.example` → `.env`, start docker compose, then `pnpm dev`. Health probe at `http://localhost:4000/healthz`, Swagger UI at `/docs`.

## When Working Here

- Before writing code, confirm which phase you're in and whether prerequisites from prior phases are actually done (don't assume).
- The plan references frontend files with absolute paths to `/home/dhimasadip/coding/vestalyze/...` — those are read-only references for contract/type mirroring, not files to modify from this repo.
- Don't introduce Supabase, Prisma, or Express — the stack choices in §3 are deliberate.
- Indonesian variable/comment naming is acceptable where it mirrors PRD terminology (e.g., `lapkeu`, `sektor`); API field names stay English per the FE contract.
