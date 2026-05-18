// Phase 10 vendor adapter scaffold — KSEI feed (plan §3.3 + §10).
//
// Real implementation lands once the IDX vendor contract is signed; the
// scaffold exists so the wiring (factory, env config, intraday worker) can
// land ahead of the contract. Methods throw a clearly labelled error so a
// misconfigured deploy fails fast instead of silently serving stale data.

import type { Candle, Closer, MarketDataAdapter, Quote } from './adapter';

export interface KseiAdapterOptions {
  endpoint: string;
  apiKey: string;
  streamEndpoint?: string;
}

const NOT_IMPLEMENTED = 'KseiAdapter not implemented: awaiting vendor contract (plan §10 Phase 10)';

export class KseiAdapter implements MarketDataAdapter {
  readonly name = 'ksei';

  constructor(private readonly opts: KseiAdapterOptions) {
    if (!opts.endpoint) {
      throw new Error('KseiAdapter requires `endpoint` (MARKET_DATA_ENDPOINT)');
    }
    if (!opts.apiKey) {
      throw new Error('KseiAdapter requires `apiKey` (MARKET_DATA_API_KEY)');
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
