import { buildApp } from './app.js';
import { env } from './config/env.js';
import { closeDb } from './db/client.js';
import { closeRedis } from './services/redis.js';
import { closeBetterStackStream } from './services/logging/betterstack.js';
import {
  startAlertWorkers,
  startIntradayIngestor,
  startSubscriptionRenewWorker,
  startUuPdpWorkers,
  stopAlertWorkers,
} from './workers/index.js';

async function main() {
  const app = await buildApp();

  if (env.ENABLE_ALERT_WORKERS) {
    try {
      await startAlertWorkers();
      app.log.info({ intervalMs: env.ALERT_EVAL_INTERVAL_MS }, 'alert workers started');
    } catch (err) {
      app.log.error({ err }, 'failed to start alert workers');
    }
  }

  if (env.ENABLE_INTRADAY_INGESTOR) {
    try {
      await startIntradayIngestor();
      app.log.info(
        {
          intervalMs: env.INTRADAY_INGESTOR_INTERVAL_MS,
          provider: env.MARKET_DATA_PROVIDER,
        },
        'market-data intraday ingestor started',
      );
    } catch (err) {
      app.log.error({ err }, 'failed to start intraday ingestor');
    }
  }

  if (env.ENABLE_SUBSCRIPTION_RENEW) {
    try {
      await startSubscriptionRenewWorker();
      app.log.info(
        {
          intervalMs: env.SUBSCRIPTION_RENEW_INTERVAL_MS,
          graceHours: env.SUBSCRIPTION_GRACE_HOURS,
          provider: env.PAYMENT_PROVIDER,
        },
        'subscription renew worker started',
      );
    } catch (err) {
      app.log.error({ err }, 'failed to start subscription renew worker');
    }
  }

  if (env.ENABLE_UU_PDP_WORKERS) {
    try {
      await startUuPdpWorkers();
      app.log.info(
        {
          sweepMs: env.UU_PDP_SWEEP_INTERVAL_MS,
          graceDays: env.ERASURE_HARD_DELETE_AFTER_DAYS,
          exportTtlH: env.DATA_EXPORT_DOWNLOAD_TTL_HOURS,
        },
        'UU PDP workers started (user.export + user.hard-delete)',
      );
    } catch (err) {
      app.log.error({ err }, 'failed to start UU PDP workers');
    }
  }

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await stopAlertWorkers();
      await closeDb();
      await closeRedis();
      await closeBetterStackStream();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'shutdown error');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    await app.listen({ host: env.HOST, port: env.PORT });
  } catch (err) {
    app.log.error({ err }, 'failed to start');
    process.exit(1);
  }
}

void main();
