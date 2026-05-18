import { createMarketDataAdapter } from './factory';
import type { MarketDataAdapter } from './adapter';

export type { MarketDataAdapter, Quote, Candle, Closer } from './adapter';
export { DummyAdapter, dummyAdapter } from './dummy-adapter';
export { KseiAdapter } from './ksei-adapter';
export { RtiAdapter } from './rti-adapter';
export {
  SNAPSHOT_RETENTION_SECONDS,
  createInMemorySnapshotStore,
  createRedisSnapshotStore,
  quoteSnapshots,
  type QuoteSnapshot,
  type QuoteSnapshotStore,
} from './snapshots';

// MARKET_DATA_PROVIDER picks the adapter at boot. With no contract yet, the
// default is `dummy` (plan §10) and downstream callers stay vendor-agnostic.
export const marketData: MarketDataAdapter = createMarketDataAdapter();
