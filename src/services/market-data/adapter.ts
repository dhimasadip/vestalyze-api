export interface Quote {
  ticker: string;
  ts: Date;
  price: number;
  changeAbs: number;
  changePercent: number;
  volume: number;
  mktCap?: number;
}

export interface Candle {
  ticker: string;
  ts: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type Closer = () => Promise<void>;

export interface MarketDataAdapter {
  readonly name: string;
  fetchQuote(ticker: string): Promise<Quote | null>;
  fetchOhlcv(ticker: string, from: Date, to: Date): Promise<Candle[]>;
  subscribeStream?(tickers: string[], onTick: (q: Quote) => void): Closer;
}
