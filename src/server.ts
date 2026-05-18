import { buildApp } from './app.js';
import { env } from './config/env.js';
import { closeDb } from './db/client.js';
import { closeRedis } from './services/redis.js';
import {
  startAlertWorkers,
  startIntradayIngestor,
  startSubscriptionRenewWorker,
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

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await stopAlertWorkers();
      await closeDb();
      await closeRedis();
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
