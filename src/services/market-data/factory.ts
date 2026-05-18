// Picks the MarketDataAdapter at boot based on MARKET_DATA_PROVIDER. Defaults
// to DummyAdapter so dev + tests work without a vendor account.

import { env } from '../../config/env.js';
import type { MarketDataAdapter } from './adapter';
import { dummyAdapter } from './dummy-adapter';
import { KseiAdapter } from './ksei-adapter';
import { RtiAdapter } from './rti-adapter';

export function createMarketDataAdapter(): MarketDataAdapter {
  switch (env.MARKET_DATA_PROVIDER) {
    case 'ksei': {
      if (!env.MARKET_DATA_ENDPOINT || !env.MARKET_DATA_API_KEY) {
        throw new Error(
          'MARKET_DATA_PROVIDER=ksei requires MARKET_DATA_ENDPOINT and MARKET_DATA_API_KEY',
        );
      }
      return new KseiAdapter({
        endpoint: env.MARKET_DATA_ENDPOINT,
        apiKey: env.MARKET_DATA_API_KEY,
        streamEndpoint: env.MARKET_DATA_STREAM_ENDPOINT,
      });
    }
    case 'rti': {
      if (!env.MARKET_DATA_ENDPOINT || !env.MARKET_DATA_API_KEY) {
        throw new Error(
          'MARKET_DATA_PROVIDER=rti requires MARKET_DATA_ENDPOINT and MARKET_DATA_API_KEY',
        );
      }
      return new RtiAdapter({
        endpoint: env.MARKET_DATA_ENDPOINT,
        apiKey: env.MARKET_DATA_API_KEY,
      });
    }
    case 'dummy':
    default:
      return dummyAdapter;
  }
}
