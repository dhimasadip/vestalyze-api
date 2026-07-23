import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),

  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 chars'),
  ENCRYPTION_KEY: z.string().min(32, 'ENCRYPTION_KEY must be at least 32 chars'),

  APP_BASE_URL: z.string().url().default('http://localhost:4000'),
  FRONTEND_BASE_URL: z.string().url().default('http://localhost:3000'),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),

  SENTRY_DSN: z.string().optional(),
  INTERNAL_ADMIN_TOKEN: z.string().min(16).optional(),

  // --- Phase 9: Notifications & Alert Evaluator ---
  ENABLE_ALERT_WORKERS: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),
  ALERT_EVAL_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  // PRD F-04: skip re-firing the same alert if the previous trigger lives
  // within this many minutes. Default 60min mirrors plan §8.1.
  ALERT_DEDUP_MINUTES: z.coerce.number().int().positive().default(60),
  // Set false to ignore market hours (useful for local replay).
  ALERT_RESPECT_MARKET_HOURS: z
    .string()
    .default('true')
    .transform((s) => s === 'true'),
  // Email (SendGrid). Console fallback when SENDGRID_API_KEY missing.
  SENDGRID_API_KEY: z.string().optional(),
  SENDGRID_FROM_EMAIL: z.string().email().default('alerts@vestalyze.id'),
  SENDGRID_FROM_NAME: z.string().default('Vestalyze Alerts'),
  // Push (FCM HTTP v1). Service-account JSON is the production wiring; for
  // dev, a bearer token can be injected directly (refreshed externally).
  FCM_PROJECT_ID: z.string().optional(),
  FCM_SERVICE_ACCOUNT_JSON: z.string().optional(),
  FCM_ACCESS_TOKEN: z.string().optional(),
  // SMS (Zenziva). Enterprise plan only per PRD F-22 / tier limits.
  ZENZIVA_USERKEY: z.string().optional(),
  ZENZIVA_PASSKEY: z.string().optional(),
  ZENZIVA_SENDER_ID: z.string().default('Vestalyze'),

  // --- Phase 10: Market Data Vendor Integration ---
  // Picks the MarketDataAdapter at boot. `dummy` is the default until the IDX
  // vendor contract lands (plan §10).
  MARKET_DATA_PROVIDER: z.enum(['dummy', 'ksei', 'rti']).default('dummy'),
  MARKET_DATA_ENDPOINT: z.string().url().optional(),
  MARKET_DATA_STREAM_ENDPOINT: z.string().url().optional(),
  MARKET_DATA_API_KEY: z.string().optional(),
  // Per-replica gate. Only the dedicated worker node should run the tick;
  // HTTP replicas leave it false so the ingest isn't fanned out N times.
  ENABLE_INTRADAY_INGESTOR: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),
  INTRADAY_INGESTOR_INTERVAL_MS: z.coerce.number().int().positive().default(60_000),
  INTRADAY_RESPECT_MARKET_HOURS: z
    .string()
    .default('true')
    .transform((s) => s === 'true'),

  // --- Phase 11: Subscriptions & Payments ---
  // Picks the PaymentAdapter at boot. Midtrans is the primary integration per
  // plan §3.3; Xendit is the fallback with the same adapter shape.
  PAYMENT_PROVIDER: z.enum(['midtrans', 'xendit', 'dummy']).default('dummy'),
  // Midtrans (Snap + Core API + webhook signature verify per plan §6.4).
  MIDTRANS_SERVER_KEY: z.string().optional(),
  MIDTRANS_CLIENT_KEY: z.string().optional(),
  MIDTRANS_IS_PRODUCTION: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),
  // Xendit invoice fallback (plan §11).
  XENDIT_SECRET_KEY: z.string().optional(),
  XENDIT_CALLBACK_TOKEN: z.string().optional(),
  // State machine grace window (plan §11): trial → active → grace (3 hari) →
  // cancelled/expired. The renew job extends the period or downgrades after
  // this many hours past `current_period_end`.
  SUBSCRIPTION_GRACE_HOURS: z.coerce.number().int().nonnegative().default(72),
  // Per-replica gate. Only the dedicated worker node should run the daily tick;
  // HTTP replicas leave it false so the cron isn't fanned out N times.
  ENABLE_SUBSCRIPTION_RENEW: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),
  // 24h default; plan §8.1 says "harian 02:00 WIB" — the worker uses a
  // repeatable interval; cron-style wall-clock scheduling is a Phase 12 item.
  SUBSCRIPTION_RENEW_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(24 * 60 * 60 * 1000),

  // --- Phase 12: Hardening, Observability, Compliance (plan §12, PRD §7) ---
  // Per-IP token bucket budgets per 60s window. Plan §7 defaults: 60/min
  // unauth, 600/min auth.
  RATE_LIMIT_ENABLED: z
    .string()
    .default('true')
    .transform((s) => s === 'true'),
  RATE_LIMIT_UNAUTH_PER_MIN: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_AUTH_PER_MIN: z.coerce.number().int().positive().default(600),
  // Trust X-Forwarded-For only behind a known proxy. Disable in dev when
  // calling localhost directly; flip on under Railway/Fly LB.
  RATE_LIMIT_TRUST_PROXY: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),

  // Better Stack log drain. Unset = noop. Set token + base URL to ship Pino
  // batches to the Better Stack ingest endpoint.
  BETTERSTACK_SOURCE_TOKEN: z.string().optional(),
  BETTERSTACK_INGEST_URL: z.string().url().default('https://in.logs.betterstack.com'),

  // UU PDP (UU No. 27/2022) compliance.
  // Soft-delete grace window before user.hard-delete worker purges the row.
  ERASURE_HARD_DELETE_AFTER_DAYS: z.coerce.number().int().positive().default(30),
  // Lifetime of a data-export download link (PRD §7: GDPR-style export).
  DATA_EXPORT_DOWNLOAD_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .default(7 * 24),
  // Per-replica gate. Only the dedicated worker node should run the UU PDP
  // cron — both `user.export` and `user.hard-delete` ride this flag.
  ENABLE_UU_PDP_WORKERS: z
    .string()
    .default('false')
    .transform((s) => s === 'true'),
  // Hard-delete sweep cadence; default 6h is enough headroom against a 30d
  // grace window while keeping the cron tick chatter low.
  UU_PDP_SWEEP_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(6 * 60 * 60 * 1000),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
