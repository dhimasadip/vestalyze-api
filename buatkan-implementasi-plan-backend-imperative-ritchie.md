# Vestalyze — Backend Implementation Plan (MVP + Growth, Bulan 1–6)

> Referensi PRD: [Vestalyze_PRD_v1.1.md](/home/dhimasadip/coding/vestalyze/Vestalyze_PRD_v1.1.md)
> Frontend existing: `/home/dhimasadip/coding/vestalyze/apps/web` (Next.js 16 + mock API routes)
> Plan ini mencakup MVP Fase 1 (Bulan 1–3) + Growth Fase 2 (Bulan 4–6) sesuai PRD §8.

---

## 1. Context

Frontend Vestalyze sudah lengkap untuk seluruh modul MVP+Growth dengan 17 API route group di `apps/web/src/app/api/**` yang saat ini memanggil `mockServices` (in-memory store di `apps/web/src/server/mock/`). Tidak ada backend riil, tidak ada database, dan tidak ada pipeline data IDX. Plan ini mendesain dan mengeksekusi backend production-grade di **repo terpisah** (`vestalyze-api`) yang akan menggantikan mock services secara API-compatible — frontend tetap memanggil endpoint yang sama, hanya `NEXT_PUBLIC_API_BASE_URL` yang berubah.

Outcome yang diharapkan: setelah eksekusi plan ini, frontend dapat menonaktifkan `mockServices` sepenuhnya, semua data berasal dari Postgres/Redis, alert sungguh terkirim ke email/push/SMS, dan AI sinyal harian ter-generate via Claude Haiku 4.5.

---

## 2. Asumsi & Keputusan Penting

| # | Topik | Keputusan | Catatan |
|---|---|---|---|
| K-1 | Repo strategy | **Repo terpisah** `vestalyze-api` (Fastify) + `vestalyze-worker` (FastAPI) | Bukan workspace di monorepo existing |
| K-2 | Auth | **Self-hosted Fastify JWT + Postgres** (BUKAN Supabase) | Deviasi sengaja dari PRD §5.1 F-14. Kontrol penuh, no vendor lock-in. Email-Password + Google OAuth + Apple OAuth + TOTP MFA |
| K-3 | DB | Postgres 16 self-managed + TimescaleDB extension untuk OHLCV | Hosting: Railway, region Jakarta (ap-southeast-3) |
| K-4 | Job queue | BullMQ (Node) untuk alert/notif/billing; cron Python (APScheduler) untuk batch AI/parsing | Redis 7 shared |
| K-5 | Type sharing FE↔BE | OpenAPI 3.1 spec di-generate dari TypeBox Fastify routes; FE generate types via `openapi-typescript` | Tidak share package langsung karena repo terpisah |
| K-6 | Vendor data IDX | **Blocker MVP** — plan ini ikut alur RFP. Sementara: build dengan adapter interface + provider dummy (replay seeded data) untuk dev | Per PRD §5.2 |
| K-7 | API contract | Backend MUST kompatibel dengan 17 endpoint existing di FE (lihat §6) plus tambahan baru | Backward-compat penuh, hanya base URL berubah |
| K-8 | i18n | Bahasa Indonesia only (PRD F-23) | Error messages id-ID; date format Asia/Jakarta |
| K-9 | Data residency | Postgres + Redis primary di region Jakarta (ap-southeast-3), backup di Singapore | PRD §7 UU PDP |

---

## 3. Tech Stack

### 3.1 API Tier (Node.js)

| Layer | Pilihan | Versi |
|---|---|---|
| Runtime | Node.js | 22 LTS |
| Framework | Fastify | 5.x |
| Validation/Types | TypeBox | latest |
| ORM/Query | **Drizzle ORM** + node-postgres | latest |
| Migration | drizzle-kit | latest |
| Auth | jose (JWT), argon2 (hash), otplib (TOTP) | latest |
| Queue | BullMQ | 5.x |
| Cache | ioredis | 5.x |
| Logger | pino + pino-pretty | latest |
| Test | vitest + supertest + testcontainers | latest |
| Lint | ESLint flat + Prettier | latest |
| Build | tsup (ESM bundle) | latest |

### 3.2 Worker Tier (Python)

| Layer | Pilihan | Versi |
|---|---|---|
| Runtime | Python | 3.12 |
| Framework | FastAPI (internal triggers) + APScheduler | latest |
| Scheduler | APScheduler (cron in-process) | latest |
| AI SDK | `anthropic` (Claude SDK) | latest |
| PDF parse | pdfplumber + pypdf + pytesseract (OCR fallback) | latest |
| HTTP | httpx | latest |
| DB | asyncpg (Postgres) | latest |
| Queue consumer | BullMQ via `bullmq-py` atau Redis Streams native | latest |
| Test | pytest + pytest-asyncio | latest |

### 3.3 Infrastruktur

| Komponen | Provider | Catatan |
|---|---|---|
| Postgres + TimescaleDB | Railway | Backup harian S3 |
| Redis 7 | Upstash atau Fly Redis | Region jkt |
| API hosting | Amazon EC2 | Auto-scale 2–10 instance |
| Worker hosting | Amazon EC2 | Job + cron, 1–3 instance |
| Object storage | AWS S3 | PDF lapkeu, data export |
| Email | SendGrid (primary) | Resend sebagai fallback evaluasi |
| Push notif | Firebase FCM | Apple APNs via FCM topic |
| SMS | Zenziva (primary) + RajaSMS (fallback) | Enterprise only |
| Payment | Midtrans Snap (primary) + Xendit Invoice (fallback) | Webhook signature wajib |
| Observability | Sentry (error) + Better Stack (logs+uptime) | Per PRD §7 |
| Secrets | Doppler atau Fly secrets | KMS-encrypted MFA secrets di Postgres column |

---

## 4. Repo Structure (`vestalyze-api`)

```
vestalyze-api/
├─ src/
│  ├─ app.ts                  # Fastify factory
│  ├─ server.ts               # Entry
│  ├─ config/
│  │  ├─ env.ts               # zod validation
│  │  └─ constants.ts         # tier limits (mirror FE), session TTL, dll
│  ├─ db/
│  │  ├─ client.ts            # Drizzle + pg pool
│  │  ├─ schema/              # 1 file per table group
│  │  │  ├─ users.ts
│  │  │  ├─ tickers.ts
│  │  │  ├─ ohlcv.ts          # TimescaleDB hypertable
│  │  │  ├─ fundamentals.ts
│  │  │  ├─ watchlists.ts
│  │  │  ├─ alerts.ts
│  │  │  ├─ formulas.ts
│  │  │  ├─ ai-signals.ts
│  │  │  ├─ news.ts
│  │  │  ├─ subscriptions.ts
│  │  │  └─ audit.ts
│  │  └─ migrations/          # drizzle-kit output
│  ├─ modules/                # Domain modules, each self-contained
│  │  ├─ auth/                # routes + service + repo
│  │  ├─ dashboard/
│  │  ├─ tickers/             # analisa, candles, news, fundamentals
│  │  ├─ screener/
│  │  ├─ comparison/
│  │  ├─ formulas/
│  │  ├─ watchlists/
│  │  ├─ alerts/
│  │  ├─ insights/
│  │  ├─ sectors/
│  │  ├─ subscriptions/       # Phase 2
│  │  └─ me/                  # profile, push tokens, data export, erasure
│  ├─ plugins/                # Fastify plugins
│  │  ├─ auth.ts              # JWT verify decorator
│  │  ├─ rate-limit.ts        # @fastify/rate-limit + Redis
│  │  ├─ cors.ts
│  │  ├─ helmet.ts
│  │  ├─ sentry.ts
│  │  ├─ openapi.ts           # @fastify/swagger
│  │  └─ tier-gate.ts         # decorator enforce tier limits
│  ├─ services/               # cross-cutting infra
│  │  ├─ redis.ts
│  │  ├─ queue.ts             # BullMQ factory
│  │  ├─ email/               # SendGrid adapter
│  │  ├─ push/                # FCM adapter
│  │  ├─ sms/                 # Zenziva/RajaSMS adapter
│  │  ├─ payments/            # Midtrans + Xendit adapter
│  │  ├─ market-data/         # vendor adapter interface
│  │  └─ ai/                  # Anthropic client + prompt cache
│  ├─ workers/                # BullMQ workers (Node-side)
│  │  ├─ alert-evaluator.ts
│  │  ├─ alert-dispatcher.ts
│  │  ├─ subscription-renew.ts
│  │  └─ rate-limit-reset.ts
│  ├─ utils/
│  │  ├─ formula-engine.ts    # Expression parser+evaluator (PEMDAS)
│  │  ├─ tier-limits.ts
│  │  ├─ delay-shift.ts       # tier-aware quote delay
│  │  └─ wib.ts               # Asia/Jakarta helpers
│  └─ types/
│     └─ domain.ts            # 1:1 mirror of FE types/domain.ts
├─ tests/
│  ├─ integration/
│  ├─ unit/
│  └─ fixtures/
├─ scripts/
│  ├─ seed-tickers.ts
│  └─ seed-dev.ts             # Pakai dataset dari FE mockStore
├─ openapi/                   # auto-generated
├─ docker-compose.yml         # Postgres + Redis lokal
├─ Dockerfile
├─ fly.toml
└─ package.json
```

```
vestalyze-worker/             # Repo terpisah
├─ vestalyze_worker/
│  ├─ main.py                 # FastAPI app (health + admin triggers)
│  ├─ config.py
│  ├─ db.py                   # asyncpg pool
│  ├─ ai/
│  │  ├─ client.py            # Anthropic
│  │  ├─ signal_prompt.py
│  │  └─ chat_prompt.py
│  ├─ jobs/
│  │  ├─ ai_signal_daily.py
│  │  ├─ fundamental_parser.py
│  │  ├─ financial_health_scorer.py
│  │  ├─ news_ingestor.py
│  │  └─ market_data_eod.py
│  ├─ scheduler.py            # APScheduler cron registry
│  └─ utils/wib.py
├─ tests/
└─ pyproject.toml
```

---

## 5. Database Schema (Postgres 16 + TimescaleDB)

Mirror FE domain types ([apps/web/src/types/domain.ts](apps/web/src/types/domain.ts)) di sisi server. Tabel utama:

### 5.1 Identity & Auth

| Table | Kolom Inti | Catatan |
|---|---|---|
| `users` | id (uuid pk), email (citext unique), password_hash (argon2id), full_name, plan (enum free\|pro\|enterprise), preferred_ticker, email_verified_at, mfa_enabled, mfa_secret_encrypted (bytea, KMS), created_at, deleted_at | Soft delete; encrypt MFA secret with envelope |
| `oauth_accounts` | id, user_id (fk), provider (google\|apple), provider_user_id, email_at_link, created_at, UNIQUE(provider, provider_user_id) | |
| `refresh_tokens` | id (uuid pk), user_id, token_hash (sha256), family_id (uuid), expires_at, revoked_at, replaced_by, user_agent, ip | Rotation: setiap refresh, issue baru + revoke lama (family reuse-detection) |
| `email_verifications` | id, user_id, token_hash, expires_at, consumed_at | 24h TTL |
| `password_resets` | id, user_id, token_hash, expires_at, consumed_at | 1h TTL |
| `push_tokens` | id, user_id, fcm_token, device_id, platform, last_seen_at | |

### 5.2 Market & Reference Data

| Table | Kolom Inti | Catatan |
|---|---|---|
| `sectors` | code (pk, idx_ic_code), name, parent_code | Hardcode 10 sektor IDX-IC |
| `tickers` | ticker (text pk), name, sector_code (fk), sub_sector, listing_date, lot_size, is_active | Seed 800+ IDX tickers |
| `ohlcv` | ticker, ts (timestamptz), open, high, low, close, volume — PK (ticker, ts) | **TimescaleDB hypertable** partitioned by week; chunk 1 minggu; compress > 30 hari |
| `latest_quotes` | ticker (pk), ts, price, change_abs, change_percent, volume, mkt_cap | Hot table; updated by ingestor |
| `fundamentals` | ticker, period_type (Q\|Y), period_end (date), revenue, gross_profit, operating_income, net_income, eps, equity, total_assets, total_debt, current_assets, current_liabilities, ocf, dividend_per_share, … (50+ kolom) — PK (ticker, period_type, period_end) | Sumber: PDF lapkeu IDX e-disclosure |
| `fundamental_raw` | id, ticker, period_end, source_url, raw_json, parsed_at, parser_version | Provenance |
| `financial_health_scores` | ticker, period_end, profitability, growth, valuation, liquidity, dividend, overall, computed_at | Skor 0–10 per axis, rubrik Appendix C PRD |
| `valuation_cache` | ticker (pk), per, pbv, ev_ebitda, ps_ratio, badge, computed_at | Refresh saat fundamental atau price update |
| `news_articles` | id, source, url (unique), published_at, title, summary, raw_excerpt, related_tickers (text[]), language | RSS ingestor |
| `ai_signals` | id, ticker, signal_date (date), signal (bullish\|neutral\|bearish), strength (1–10), reason, model_version, generated_at, UNIQUE(ticker, signal_date) | Batch daily |

### 5.3 User Data

| Table | Kolom Inti | Catatan |
|---|---|---|
| `watchlists` | id (uuid), user_id, name, sort_order, created_at | Tier limit |
| `watchlist_tickers` | watchlist_id (fk), ticker (fk), position, added_at — PK (watchlist_id, ticker) | |
| `formulas` | id, user_id, name, expression (text), category (enum), output_format (enum), is_public, version, updated_at | Versioning via append-only `formula_revisions` opsional |
| `screener_presets` | id, user_id, name, filters (jsonb), created_at | |
| `alerts` | id, user_id, ticker, condition (above\|below\|touches), target_price, channels (text[]), note, is_active, last_evaluated_at, created_at, updated_at | |
| `alert_history` | id, alert_id (fk), triggered_at, triggered_price, delivered_channels (text[]), notification_status (jsonb) | |

### 5.4 Subscriptions & Audit

| Table | Kolom Inti | Catatan |
|---|---|---|
| `subscriptions` | id, user_id, plan, status (trial\|active\|grace\|cancelled\|expired), billing_cycle (monthly\|yearly), current_period_start, current_period_end, midtrans_subscription_id, cancelled_at | |
| `payment_transactions` | id, user_id, provider (midtrans\|xendit), order_id (unique), gross_amount, currency (IDR), status, raw_payload (jsonb), settled_at | |
| `ai_usage_log` | id, user_id, model (haiku\|sonnet\|opus), ticker, tokens_in, tokens_out, cost_usd, request_id, created_at | Untuk billing + abuse |
| `rate_limit_buckets_daily` | user_id, bucket_key (ticker_analysis\|ai_signal), date_wib, count — PK (user_id, bucket_key, date_wib) | Reset 00:00 WIB via cron |
| `audit_log` | id, user_id, actor_ip, action, resource_type, resource_id, before (jsonb), after (jsonb), created_at | Auth events + tier changes |
| `data_export_requests` | id, user_id, status (queued\|processing\|ready\|failed), file_url, expires_at, created_at | UU PDP |
| `deletion_requests` | id, user_id, status, requested_at, hard_delete_at | Hard delete after 30 days |

### 5.5 Indexes (kritis)

- `ohlcv` (ticker, ts DESC) BRIN selain hypertable index
- `news_articles` GIN(related_tickers)
- `ai_signals` (ticker, signal_date DESC)
- `alerts` (is_active, ticker) — alert evaluator scans by ticker
- `watchlists` (user_id)
- `formulas` (user_id)
- `audit_log` (user_id, created_at DESC)

---

## 6. API Surface (mapping ke FE existing + tambahan)

Semua endpoint di bawah `/api/v1`. FE existing memakai `api.get/post/patch/delete` ke 17 route — semua di-cover. Endpoint baru ditandai 🆕.

### 6.1 Auth (FE: [auth/login](apps/web/src/app/api/auth/login/route.ts), [auth/logout](apps/web/src/app/api/auth/logout/route.ts))

| Method | Path | Tujuan |
|---|---|---|
| POST | `/auth/register` 🆕 | Email+password+nama, returns access+refresh, kirim verifikasi email |
| POST | `/auth/login` | Email+password (+totp opsional), set httpOnly cookie + JSON body |
| POST | `/auth/logout` | Revoke refresh token family, clear cookie |
| POST | `/auth/refresh` 🆕 | Rotate refresh, return new access |
| POST | `/auth/oauth/google` 🆕 | Google ID token → upsert user |
| POST | `/auth/oauth/apple` 🆕 | Apple identity token → upsert user |
| POST | `/auth/mfa/setup` 🆕 | Returns provisioning URI + QR |
| POST | `/auth/mfa/verify` 🆕 | Konfirmasi enable MFA |
| POST | `/auth/mfa/disable` 🆕 | Verify current TOTP, disable |
| POST | `/auth/password/forgot` 🆕 | Kirim email reset |
| POST | `/auth/password/reset` 🆕 | Token + new password |
| POST | `/auth/email/verify` 🆕 | Konsumsi token |
| GET  | `/auth/me` 🆕 | Profil current user (FE saat ini decode dari cookie sendiri) |

### 6.2 Dashboard, Tickers, Screener, Comparison

| Method | Path | FE existing? |
|---|---|---|
| GET  | `/dashboard` | ✅ |
| GET  | `/sectors` 🆕 | (mendukung FE filter sektor) |
| GET  | `/tickers` 🆕 | Search/autocomplete |
| GET  | `/tickers/:ticker` | ✅ (`/analisa/:ticker`) — disesuaikan path |
| GET  | `/tickers/:ticker/candles?timeframe=1H\|1D\|1W\|1M\|YTD\|1Y` 🆕 | Aggregasi TimescaleDB `time_bucket` |
| GET  | `/tickers/:ticker/news` 🆕 | |
| GET  | `/tickers/:ticker/fundamentals` 🆕 | Phase 2 (Bulan 5) — lapkeu 5 tahun |
| GET  | `/tickers/:ticker/financial-statements?type=income\|balance\|cashflow&years=5` 🆕 | Phase 2 |
| POST | `/screener` | ✅ |
| GET  | `/screener/presets` | ✅ |
| POST | `/screener/presets` | ✅ |
| DELETE | `/screener/presets/:id` | ✅ |
| POST | `/comparison` | ✅ — tier-gated max ticker; preset banking/insurance/generic |

### 6.3 Formulas, Watchlists, Alerts, Insights

| Method | Path | FE existing? |
|---|---|---|
| GET  | `/formulas` | ✅ |
| POST | `/formulas` | ✅ — eval expression, validate, tier-gated |
| PATCH | `/formulas/:id` | ✅ |
| DELETE | `/formulas/:id` | ✅ |
| GET  | `/formulas/variables` | ✅ |
| POST | `/formulas/:id/test` 🆕 | Body `{ticker}` returns evaluasi (null handling) |
| GET  | `/watchlists` | ✅ |
| POST | `/watchlists` | ✅ |
| PATCH | `/watchlists/:id` | ✅ |
| DELETE | `/watchlists/:id` | ✅ |
| POST | `/watchlists/:id/tickers` | ✅ |
| DELETE | `/watchlists/:id/tickers/:ticker` | ✅ |
| GET  | `/alerts` | ✅ |
| POST | `/alerts` | ✅ |
| PATCH | `/alerts/:id` | ✅ — partial payload (PRD F-04) |
| DELETE | `/alerts/:id` | ✅ |
| GET  | `/alerts/history` | ✅ |
| GET  | `/insights?ticker=` | ✅ |
| POST | `/insights/chat` 🆕 | Phase 2 Bulan 5 — Claude Sonnet 4.6 |

### 6.4 Me, Subscriptions, Webhooks, Admin

| Method | Path | Phase |
|---|---|---|
| GET  | `/me` 🆕 | MVP |
| PATCH | `/me` 🆕 | MVP |
| GET  | `/me/usage` 🆕 | Returns daily counters (ticker/AI signal) |
| POST | `/me/push-tokens` 🆕 | Phase 2 Bulan 4 |
| DELETE | `/me/push-tokens/:id` 🆕 | Phase 2 |
| POST | `/me/data-export` 🆕 | UU PDP — async, email link |
| DELETE | `/me` 🆕 | UU PDP Right to Erasure — soft delete + scheduled hard delete |
| GET  | `/subscriptions/me` 🆕 | Phase 2 |
| POST | `/subscriptions/checkout` 🆕 | Returns Midtrans Snap token |
| POST | `/subscriptions/cancel` 🆕 | |
| POST | `/webhooks/midtrans` 🆕 | Signature verify; idempotent |
| POST | `/webhooks/xendit` 🆕 | Fallback |
| GET  | `/healthz` 🆕 | Liveness |
| GET  | `/readyz` 🆕 | DB + Redis check |
| POST | `/internal/jobs/:name/trigger` 🆕 | Admin token only |

### 6.5 Response Envelope

Semua sukses: `{ data: <payload> }`. Error: `{ error: { code, message, fields? } }`. HTTP status: 200/201/204/4xx/5xx standar. Pagination via `?limit=&cursor=` (opaque base64).

---

## 7. Cross-Cutting Concerns

### 7.1 Auth & Sessions

- Access token (JWT, HS256 atau EdDSA): 15 menit, payload `{sub, plan, mfa, iat, exp, jti}`. Disimpan di cookie httpOnly + body (FE pilih). Cookie `vestalyze_session` di-set untuk kompatibilitas dengan middleware FE existing ([apps/web/middleware.ts](apps/web/src/middleware.ts)) — token format mock di FE digantikan dengan JWT real, FE middleware tetap valid (cukup cek presence).
- Refresh token: 30 hari, opaque 256-bit random, hash sha256 disimpan, family_id untuk reuse-detection (auto-revoke seluruh family bila token yang sudah revoked dipakai lagi).
- Cookie flags: `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000` (refresh). Access token disimpan di memori FE (TanStack Query) atau cookie secondary.
- Password: argon2id (memory 64MB, iterations 3).
- MFA TOTP: 30s window, 6 digits, otplib; secret encrypted dengan KMS envelope key di Postgres.
- OAuth: validasi ID token signature via JWKS (Google) / Apple public keys.

### 7.2 Tier Enforcement

Decorator Fastify `requireTier(min)` + repository check counter sebelum INSERT:

- Watchlists: `count(watchlists where user)` < `TIER_WATCHLIST_LIMITS[plan].lists`; `count(watchlist_tickers where watchlist_id)` < `tickersPerList`
- Formulas: `count(formulas where user)` < `TIER_FORMULA_LIMITS[plan]`
- Alerts: `count(alerts where user and is_active)` < `TIER_ALERT_LIMITS[plan].count`; `channels ⊆ TIER_ALERT_LIMITS[plan].channels`
- Comparison: `tickers.length` ≤ `TIER_COMPARISON_LIMITS[plan]`
- Ticker analyses/day & AI signal/day: increment `rate_limit_buckets_daily` di transaction; reject saat melebihi.

Konstanta mirror dari [apps/web/src/lib/constants.ts](apps/web/src/lib/constants.ts) — duplikasi DI-justifikasi (separate repo) dan diverifikasi via contract test.

### 7.3 Rate Limiting (PRD F-22)

`@fastify/rate-limit` + Redis store:
- Global per IP: 60 req/min unauth; 600 req/min auth
- Per route (auth login): 5/menit per IP+email
- AI endpoints: tambahan daily quota per user (lihat 7.2)

### 7.4 Quote Delay (PRD §6)

Saat read `latest_quotes` atau OHLCV terbaru, terapkan offset berdasarkan plan:
- Free: gunakan price `now − 15min` (lookup di TimescaleDB or Redis snapshot 15min ago)
- Pro: `now − 5min` best-effort
- Enterprise: live (≤60s)

Implementasi: Redis maintain rolling snapshot bucket per ticker (5min, 15min, live). Job ingestor populate ketiganya.

### 7.5 Observability (PRD F-21)

- Sentry SDK di Fastify (`@sentry/node`) + Python worker
- pino → JSON → stdout → Better Stack drain
- Request ID propagation via `x-request-id`
- Metric: Prometheus endpoint `/metrics` (atau OTel) untuk QPS, latency P50/P95/P99
- Uptime check eksternal: UptimeRobot ping `/healthz` setiap 60s

### 7.6 Compliance UU PDP (PRD §7)

- Data export: job collect semua data user → ZIP JSON → R2 signed URL → email user; expire 7 hari
- Right to erasure: soft-delete user, set `deleted_at`. Cron `hard-delete-erased-users` jalan harian, hapus permanen 30 hari setelah soft-delete (kecuali ada legal hold)
- Audit log retain 7 tahun untuk auth/payment events
- Breach runbook: `docs/INCIDENT_RESPONSE.md`, target notif Kominfo ≤ 3×24 jam

---

## 8. Background Jobs

### 8.1 BullMQ (Node)

| Job | Trigger | Tujuan |
|---|---|---|
| `alert.evaluate` | Cron tiap 60s saat market hours (09:00–15:30 WIB Sen-Jum) | Scan active alerts; jika `latest_quotes` price meets condition AND `last_evaluated_at < threshold` → enqueue dispatch |
| `alert.dispatch` | Trigged by evaluate | Fanout ke email/push/sms providers per `channels[]`; tulis ke `alert_history` |
| `subscription.renew` | Cron harian 02:00 WIB | Cek subscriptions yang due, panggil Midtrans recurring API |
| `rate-limit.reset` | Cron harian 00:00 WIB Asia/Jakarta | Truncate `rate_limit_buckets_daily` rows < hari ini |
| `data-export.build` | On-demand (API request) | Collect → ZIP → R2 → email |
| `user.hard-delete` | Cron harian | Hapus user yang soft-delete > 30 hari |

### 8.2 Python Worker (APScheduler)

| Job | Trigger | Tujuan |
|---|---|---|
| `ai-signal.daily` | Cron 06:00 WIB Sen-Jum | Iterasi ~700 ticker, panggil Claude Haiku 4.5 dengan prompt cache (system+fundamentals block), upsert `ai_signals`. Target selesai sebelum 08:30 WIB (PRD AC §4.8) |
| `fundamental.parse` | On-demand (admin trigger) atau cron mingguan | Crawl IDX e-disclosure feed → download PDF → pdfplumber + Claude Haiku untuk extract → upsert `fundamentals` + `fundamental_raw` |
| `financial-health.score` | Cron harian 17:00 WIB (post-close) | Recompute 5-axis z-score per ticker per sektor (rubrik Appendix C) → upsert `financial_health_scores` |
| `news.ingest` | Cron tiap 15 menit | RSS poll: Bisnis.com, Kontan, CNBC ID, Investor Daily; dedup via URL hash + title MinHash; summarize via Haiku; tag related tickers |
| `market-data.eod` | Cron 16:30 WIB (post-close + 1h) | Adapter vendor IDX → OHLCV final ke `ohlcv` + close ke `latest_quotes` |
| `market-data.intraday` | Cron 60s saat market hours | Adapter vendor → `latest_quotes` + Redis bucket; produce 5min/15min snapshot |

### 8.3 Vendor Adapter Interface

```ts
interface MarketDataAdapter {
  fetchQuote(ticker: string): Promise<Quote>;
  fetchOhlcv(ticker: string, from: Date, to: Date): Promise<Candle[]>;
  subscribeStream?(tickers: string[], onTick: (q: Quote) => void): Closer;
}
```

Implementations:
- `KseiAdapter` — saat kontrak final
- `RtiAdapter` — alternatif
- `DummyAdapter` — replay dataset seeded ([apps/web/src/server/mock/datasets.ts](apps/web/src/server/mock/datasets.ts)) untuk dev

---

## 9. Formula Engine (PRD §4.4, F-09)

Modul `src/utils/formula-engine.ts` (Node) + mirror Python untuk eval massal:

- **Parser**: shunting-yard → AST. Token: numeric literal, variable identifier (`PER`, `EPS`, `NetIncome`, dll), operators `+ - * / ^`, functions `SQRT POWER ABS MIN MAX AVG IF LOG EXP`, parens
- **PEMDAS**: `()` > fn > `^` (right-assoc) > `* /` > `+ -`
- **Variable resolution**: query `fundamentals` + `latest_quotes` per ticker
- **Null handling** (PRD F-09): jika salah satu input null → return `null` + reason `"Variable X missing"`; UI render badge "Data Tidak Lengkap"
- **Output format**: `multiplier | percent | idr`; format hanya di response layer
- **Safety**: max AST depth 50, max expression length 500 char, no I/O dalam fn, no infinite loop
- **Test on ticker**: endpoint `POST /formulas/:id/test {ticker}` → evaluasi instan, target ≤1 detik (AC PRD)

Formula Library built-in (Phase 2 Bulan 5): Graham Number, Piotroski Score, Z-Score Altman, NCAV — seeded ke `formulas` dengan `is_public=true, user_id=NULL`.

---

## 10. Implementation Phases (12 phases over ~10 weeks)

Dependency: vendor data IDX adalah blocker untuk Phase 10. Sampai vendor terkunci, semua endpoint pakai `DummyAdapter` dengan dataset seeded.

### Phase 0 — Project Bootstrap (Week 1)

- Init repo `vestalyze-api` + `vestalyze-worker`
- Docker Compose: Postgres 16 (+ timescaledb), Redis 7
- Fastify boilerplate + pino logger + helmet + cors + sentry plugin
- Env validation (zod)
- ESLint flat + Prettier + vitest + GitHub Actions CI (lint, typecheck, test)
- Drizzle setup + `drizzle-kit` migrations folder
- OpenAPI plugin `@fastify/swagger` + `@fastify/swagger-ui`
- Health endpoints `/healthz`, `/readyz`
- Dockerfile + fly.toml (region jkt)

**Critical files**:
- `src/app.ts`, `src/server.ts`, `src/config/env.ts`, `docker-compose.yml`, `.github/workflows/ci.yml`

### Phase 1 — Auth & Identity (Week 2)

- Schema: `users`, `oauth_accounts`, `refresh_tokens`, `email_verifications`, `password_resets`, `audit_log`
- Modul `modules/auth`: register, login, logout, refresh, me, password reset, email verify
- argon2id + jose JWT + refresh rotation w/ family reuse-detection
- MFA TOTP: setup, verify, disable
- OAuth Google + Apple ID-token verify (JWKS cache)
- SendGrid adapter di `services/email`
- Audit logging untuk semua auth events
- Tests: unit (token rotation reuse → revoke family) + integration (full register→login→refresh→logout flow)

**Critical files**:
- `src/modules/auth/routes.ts`, `src/modules/auth/service.ts`, `src/plugins/auth.ts`, `src/db/schema/users.ts`

### Phase 2 — Market Reference Data (Week 2–3)

- Schema: `sectors`, `tickers`, `ohlcv` (hypertable), `latest_quotes`, `news_articles`
- Seed script `scripts/seed-tickers.ts` import 800+ ticker dari sumber IDX official list + sektor mapping IDX-IC
- Backfill OHLCV historis 2 tahun via DummyAdapter (replay seed)
- Modul `modules/sectors` + `modules/tickers` (list/search/detail)
- Redis cache layer untuk `tickers` (15min TTL)

**Critical files**:
- `src/db/schema/tickers.ts`, `src/db/schema/ohlcv.ts`, `scripts/seed-tickers.ts`

### Phase 3 — Dashboard, Analisa, Screener (Week 3–4)

- Modul `modules/dashboard`: aggregate IHSG/LQ45 dari `ohlcv`, breadth dari `latest_quotes`, sektor perf, news feed, AI signal teaser
- Modul `modules/tickers` analisa: gabung `latest_quotes` + `valuation_cache` + `financial_health_scores` + technicals (compute MA/RSI/MACD on-demand atau materialize)
- Endpoint `/tickers/:ticker/candles` pakai `time_bucket(timeframe, ts)` TimescaleDB
- Modul `modules/screener`: builder SQL dari `filters` payload; sort/paginate; preset CRUD
- Modul `modules/comparison`: tier-gated; preset banking/insurance/generic dengan metric set yang berbeda (PRD Appendix D)
- Tier-aware delay shift di response layer

**Critical files**:
- `src/modules/dashboard/service.ts`, `src/modules/screener/query-builder.ts`, `src/modules/comparison/presets.ts`, `src/utils/delay-shift.ts`

### Phase 4 — User Data (Watchlist, Formulas, Alerts) (Week 5)

- Schema: `watchlists`, `watchlist_tickers`, `formulas`, `screener_presets`, `alerts`, `alert_history`, `push_tokens`
- Modul `modules/watchlists` dengan tier limits
- Modul `modules/formulas` + `utils/formula-engine.ts` (parser+evaluator)
- Modul `modules/alerts` CRUD termasuk **PATCH** untuk edit (PRD F-04)
- Endpoint `/insights` membaca dari `ai_signals` (data dummy sampai Phase 6 hidup)

**Critical files**:
- `src/utils/formula-engine.ts`, `src/modules/alerts/routes.ts`, `src/plugins/tier-gate.ts`

### Phase 5 — Frontend Cutover (Week 5 akhir)

- Set `NEXT_PUBLIC_API_BASE_URL` di FE
- Update `apps/web/src/lib/api/client.ts` untuk include credentials dan attach Authorization header dari cookie
- Update FE middleware: terima JWT real (cek presence cookie cukup, atau JWKS verify edge-side)
- Hapus dependency ke `mockServices` di route handlers FE (atau buang Next.js API routes seluruhnya dan FE memanggil backend langsung — keputusan: keep Next routes as thin proxy sementara untuk compat)
- E2E smoke test: register → login → dashboard → analisa BBCA → tambah watchlist → buat alert → buat formula
- Lighthouse re-run

### Phase 6 — AI Insights Pipeline (Week 6)

- Python worker `vestalyze-worker` setup (FastAPI + APScheduler)
- Job `ai-signal.daily`:
  - Build prompt: system instruction (Indonesia, non-advisory, Bullish/Neutral/Bearish leksikon) + fundamentals block (cached) + recent technicals
  - Claude Haiku 4.5 dengan prompt caching (anchor system + fundamentals)
  - Upsert `ai_signals` per ticker per signal_date
  - Target throughput: 700 ticker / 90 menit
  - Idempotency: UNIQUE(ticker, signal_date)
- `ai_usage_log` untuk track tokens & cost
- Update endpoint `/insights` ambil dari DB
- Endpoint `/dashboard` populate `aiSignals` dari latest signal_date

**Critical files**:
- `vestalyze_worker/jobs/ai_signal_daily.py`, `vestalyze_worker/ai/signal_prompt.py`

### Phase 7 — Fundamentals & Financial Health (Week 6–7)

- Job `fundamental.parse`: download PDF IDX e-disclosure → pdfplumber tabular extract → Claude Haiku structured output → upsert `fundamentals`
- **Legal note**: review ToS sebelum production scrape; siapkan adapter alternatif KSEI bila kontrak final
- Backfill 5 tahun (Phase 2 Bulan 5 PRD) untuk 100 emiten LQ45 dulu, lalu seluruh IDX
- Job `financial-health.score`: hitung 5-axis z-score per sektor per Appendix C PRD; partial data handling (axis "--" bila >50% null)
- Endpoint `/tickers/:ticker/fundamentals` + `/tickers/:ticker/financial-statements`

**Critical files**:
- `vestalyze_worker/jobs/fundamental_parser.py`, `vestalyze_worker/jobs/financial_health_scorer.py`

### Phase 8 — News Ingestion (Week 7)

- Job `news.ingest`: RSS poll Bisnis.com, Kontan, CNBC Indonesia, Investor Daily setiap 15 menit
- Dedup: URL hash + title-MinHash similarity threshold
- Summarize bila summary kosong: Claude Haiku, max 80 kata
- Related tickers: regex `\b[A-Z]{4}\b` lalu validate against `tickers` + nama emiten fuzzy match
- Endpoint `/tickers/:ticker/news`, `/dashboard` news feed

### Phase 9 — Notifications & Alert Evaluator (Week 7–8)

- BullMQ worker `alert-evaluator` cron 60s:
  - Query active alerts grouped by ticker
  - Compare against `latest_quotes`
  - Dedupe: skip jika alert sudah triggered dalam 60 menit terakhir (`alert_history`)
  - Enqueue `alert.dispatch` per match
- Worker `alert-dispatcher`:
  - Email: SendGrid template
  - Push: FCM (Phase 2 Bulan 4) — multicast ke `push_tokens`
  - SMS: Zenziva (Phase 2 Bulan 6, Enterprise only) — Indonesia phone format E.164 +62
  - Update `alert_history.notification_status` per channel sukses/fail
- Endpoint `POST /me/push-tokens` register FCM token dari FE setelah service worker register

**Critical files**:
- `src/workers/alert-evaluator.ts`, `src/services/push/fcm.ts`, `src/services/sms/zenziva.ts`

### Phase 10 — Market Data Vendor Integration (parallel; depends on RFP)

- Begitu kontrak vendor final (PRD Phase 1 Bulan 1 milestone), implement `KseiAdapter` atau `RtiAdapter`
- Update `market-data.intraday` job pakai adapter real
- Latency target: ≤60s push ke Redis untuk Enterprise

### Phase 11 — Subscriptions & Payments (Week 9)

- Schema: `subscriptions`, `payment_transactions`
- Midtrans Snap integration:
  - `POST /subscriptions/checkout` → buat order → Midtrans Snap token → FE redirect
  - `POST /webhooks/midtrans` verify signature SHA512(order_id+status_code+gross_amount+server_key)
  - Idempotent: dedupe via `order_id` unique
- State machine: trial → active → grace (3 hari) → cancelled/expired
- Job `subscription.renew` harian
- Xendit adapter sebagai fallback (sama interface)
- Update `users.plan` setelah pembayaran sukses + audit log

### Phase 12 — Hardening, Observability, Compliance (Week 10)

- Rate limit per spec PRD §7
- Sentry + Better Stack drain wired
- UU PDP endpoints: data export, right to erasure
- Load test k6: 10K concurrent (PRD §7)
- Security review: OWASP Top 10 checklist, dependency audit, secrets scan
- Runbooks: `INCIDENT_RESPONSE.md`, `ONCALL.md`
- Lighthouse pass: LCP <2s, P95 <500ms target

---

## 11. Frontend Adjustments (apps/web)

Plan ini menyentuh FE minimal — yang perlu:

- `apps/web/src/lib/api/client.ts:1–28` — base URL env, attach Authorization Bearer, credentials: 'include'
- `apps/web/src/middleware.ts:1–42` — terima JWT real (still cookie-based, no change wajib)
- `apps/web/src/server/auth-mock.ts` — replace dengan thin `getServerSession()` yang call `/auth/me` atau decode JWT secara local
- `apps/web/src/app/api/**/*.ts` — semua 17 route handler: ganti `mockServices.X` → `fetch(API_BASE + path)`. Atau lebih bersih: hapus Next API routes, FE call backend langsung dari client component via TanStack Query. **Keputusan**: hapus Next API routes setelah Phase 5 stabil (lebih sedikit hop, lebih cepat).
- `apps/web/src/server/mock/**` — hapus seluruh folder setelah cutover

---

## 12. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Vendor data IDX belum final | Build dengan `DummyAdapter` + dataset existing; adapter pattern memudahkan swap |
| Legal ToS IDX e-disclosure untuk lapkeu scrape | Review legal di awal Phase 7; siapkan opsi KSEI berbayar |
| Cost AI Haiku untuk 700 ticker/hari | Prompt caching anchor (system+fundamentals) 90% discount; budget hard cap di `ai_usage_log` |
| TimescaleDB ops complexity | Mulai sederhana (compress > 30 hari, retention 5 tahun); monitor chunk count |
| MFA secret leak | KMS envelope encryption, never log, rotate envelope key tahunan |
| Refresh token theft | Reuse-detection family revoke; short access TTL |
| Webhook spoofing (Midtrans) | Strict signature verify; reject unsigned; replay protection via order_id idempotency |
| Frontend cutover regression | E2E smoke suite (Playwright) wajib pass sebelum cutover; feature flag `USE_REAL_BACKEND` |

---

## 13. Critical Files Reference

Frontend (read-only for backend planning, modified at cutover):
- [apps/web/src/types/domain.ts](apps/web/src/types/domain.ts) — domain types mirror
- [apps/web/src/lib/constants.ts](apps/web/src/lib/constants.ts) — tier limits source of truth
- [apps/web/src/lib/api/client.ts](apps/web/src/lib/api/client.ts) — API client (modified at cutover)
- [apps/web/src/middleware.ts](apps/web/src/middleware.ts) — auth gate
- [apps/web/src/server/mock/datasets.ts](apps/web/src/server/mock/datasets.ts) — seed data untuk dev DummyAdapter
- [apps/web/src/server/mock/services.ts](apps/web/src/server/mock/services.ts) — kontrak service yang harus di-mirror

Backend (new repo `vestalyze-api`):
- `src/app.ts`, `src/server.ts`
- `src/db/schema/*` (12 schema files)
- `src/modules/*/routes.ts` (10 module folders)
- `src/utils/formula-engine.ts`
- `src/services/market-data/adapter.ts`
- `src/workers/alert-evaluator.ts`
- `src/plugins/auth.ts`, `src/plugins/tier-gate.ts`, `src/plugins/rate-limit.ts`

Worker (new repo `vestalyze-worker`):
- `vestalyze_worker/main.py`
- `vestalyze_worker/jobs/ai_signal_daily.py`
- `vestalyze_worker/jobs/fundamental_parser.py`
- `vestalyze_worker/jobs/financial_health_scorer.py`
- `vestalyze_worker/jobs/news_ingestor.py`

---

## 14. Verification

End-to-end success kriteria:

1. **Unit tests** (vitest): formula engine PEMDAS 20+ test case; tier limit calculator; JWT rotation reuse-detection
2. **Integration tests** (testcontainers + supertest):
   - Full auth flow: register → verify email → login → refresh → MFA setup → logout
   - Watchlist tier enforcement (Free tier reject 2nd list)
   - Alert PATCH endpoint with partial payload (PRD F-04)
   - Comparison tier-gated (Free reject >2 ticker)
3. **Worker tests** (pytest): ai-signal generation idempotent rerun; fundamental parser PDF golden file
4. **Contract tests** (Pact atau snapshot): FE OpenAPI types match BE OpenAPI spec
5. **E2E** (Playwright): scenario MVP — register, dashboard load, analisa BBCA, tambah ke watchlist, set alert, buat formula
6. **Load test** (k6): 10K virtual users, target P95 <500ms (PRD §7); run pre-launch
7. **Lighthouse** rerun setelah cutover di `/saham/BBCA` — target LCP <2s (PRD §7 + observation #142)
8. **Acceptance Criteria PRD Appendix B**: tiap AC dijadikan integration test atau Playwright assertion. Ceklis lengkap di `docs/AC_CHECKLIST.md`
9. **Manual smoke** sebelum cutover:
   - Login real-user, navigasi seluruh halaman, semua data dari backend
   - Alert fired email arrive ke inbox dalam 90 detik
   - AI sinyal harian populate dashboard pagi hari
10. **Security review**: OWASP Top 10 checklist, npm audit clean, secrets not in repo (gitleaks), CSP headers

---

## 15. Timeline Summary

| Week | Fokus | Output |
|---|---|---|
| 1 | Phase 0 | Repo ready, CI green, DB+Redis up |
| 2 | Phase 1, 2 (start) | Auth complete, ticker seed loaded |
| 3 | Phase 2 (finish), 3 (start) | OHLCV backfill, dashboard endpoint |
| 4 | Phase 3 (finish) | Analisa+Screener+Comparison live |
| 5 | Phase 4, 5 | User data CRUD + frontend cutover |
| 6 | Phase 6, 7 (start) | AI signals running, fundamentals MVP |
| 7 | Phase 7 (finish), 8, 9 (start) | News pipeline, alert evaluator dev |
| 8 | Phase 9 (finish) | Email+push alerts production |
| 9 | Phase 11 | Subscriptions + payments live |
| 10 | Phase 12 | Hardening, load test, launch-ready |

Phase 10 (vendor market data) runs **parallel** sejak Week 1 (RFP & contracting), implementation Week 6–8 setelah vendor terkunci.

---

*Plan ini adalah blueprint untuk eksekusi. Setiap phase memiliki acceptance criteria internal yang harus di-tick off sebelum proceed. Untuk update / penyesuaian, edit file ini langsung — versi terakhir adalah source of truth.*
