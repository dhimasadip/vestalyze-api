// Phase 10 vendor adapter scaffold — RTI Business feed (plan §3.3 + §10).
// Alternative to KSEI; same MarketDataAdapter surface so the intraday
// ingestor and on-demand callers are vendor-agnostic.

import type { Candle, Closer, MarketDataAdapter, Quote } from './adapter';

export interface RtiAdapterOptions {
  endpoint: string;
  apiKey: string;
}

const NOT_IMPLEMENTED = 'RtiAdapter not implemented: awaiting vendor contract (plan §10 Phase 10)';

export class RtiAdapter implements MarketDataAdapter {
  readonly name = 'rti';

  constructor(private readonly opts: RtiAdapterOptions) {
    if (!opts.endpoint) {
      throw new Error('RtiAdapter requires `endpoint` (MARKET_DATA_ENDPOINT)');
    }
    if (!opts.apiKey) {
      throw new Error('RtiAdapter requires `apiKey` (MARKET_DATA_API_KEY)');
    }
  }

  async fetchQuote(_ticker: string): Promise<Quote | null> {
    throw new Error(NOT_IMPLEMENTED);
  }

  async fetchOhlcv(_ticker: string, _from: Date, _to: Date): Promise<Candle[]> {
    throw new Error(NOT_IMPLEMENTED);
  }

  subscribeStream(_tickers: string[], _onTick: (q: Quote) => void): Closer {
    throw new Error(NOT_IMPLEMENTED);
  }
}
