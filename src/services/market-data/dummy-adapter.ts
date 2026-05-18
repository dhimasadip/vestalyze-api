import type { Candle, MarketDataAdapter, Quote } from './adapter';

// Deterministic PRNG seeded from (ticker, ts) so replays are stable across runs.
function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(ticker: string, dayEpoch: number): number {
  let h = 2166136261;
  for (let i = 0; i < ticker.length; i++) {
    h ^= ticker.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= dayEpoch | 0;
  return h >>> 0;
}

const BASE_PRICES: Record<string, number> = {
  BBCA: 9_525,
  BBRI: 4_870,
  BMRI: 6_125,
  BBNI: 5_775,
  TLKM: 3_120,
  ASII: 4_850,
  UNVR: 2_310,
  GOTO: 64,
  ICBP: 11_375,
  INDF: 6_700,
};

function basePriceFor(ticker: string): number {
  const explicit = BASE_PRICES[ticker.toUpperCase()];
  if (explicit !== undefined) return explicit;
  let h = 0;
  for (let i = 0; i < ticker.length; i++) h = (h * 31 + ticker.charCodeAt(i)) | 0;
  return 500 + (Math.abs(h) % 9500);
}

function dayStartUtc(d: Date): Date {
  const out = new Date(d);
  out.setUTCHours(0, 0, 0, 0);
  return out;
}

function dayEpoch(d: Date): number {
  return Math.floor(d.getTime() / 86_400_000);
}

function genBar(ticker: string, ts: Date, prevClose: number): Candle {
  const rng = mulberry32(hashSeed(ticker, dayEpoch(ts)));
  const drift = (rng() - 0.5) * 0.04; // up to ±2%
  const open = +(prevClose * (1 + drift * 0.5)).toFixed(2);
  const close = +(prevClose * (1 + drift)).toFixed(2);
  const high = +Math.max(open, close, prevClose * (1 + Math.abs(drift) + rng() * 0.01)).toFixed(2);
  const low = +Math.min(open, close, prevClose * (1 - Math.abs(drift) - rng() * 0.01)).toFixed(2);
  const volume = Math.floor(500_000 + rng() * 4_500_000);
  return { ticker, ts, open, high, low, close, volume };
}

export class DummyAdapter implements MarketDataAdapter {
  readonly name = 'dummy';

  async fetchQuote(ticker: string): Promise<Quote> {
    const now = new Date();
    const today = dayStartUtc(now);
    const yesterday = new Date(today.getTime() - 86_400_000);
    const prev = genBar(ticker, yesterday, basePriceFor(ticker));
    const bar = genBar(ticker, today, prev.close);
    const changeAbs = +(bar.close - prev.close).toFixed(2);
    const changePercent = +((changeAbs / prev.close) * 100).toFixed(4);
    return {
      ticker,
      ts: now,
      price: bar.close,
      changeAbs,
      changePercent,
      volume: bar.volume,
    };
  }

  async fetchOhlcv(ticker: string, from: Date, to: Date): Promise<Candle[]> {
    const out: Candle[] = [];
    const startDay = dayStartUtc(from);
    const endDay = dayStartUtc(to);
    let prevClose = basePriceFor(ticker);

    // Warm up: walk forward from a stable seed point so prevClose isn't arbitrary.
    const warmupStart = new Date(startDay.getTime() - 14 * 86_400_000);
    for (
      let cursor = warmupStart;
      cursor < startDay;
      cursor = new Date(cursor.getTime() + 86_400_000)
    ) {
      prevClose = genBar(ticker, cursor, prevClose).close;
    }

    for (
      let cursor = startDay;
      cursor.getTime() <= endDay.getTime();
      cursor = new Date(cursor.getTime() + 86_400_000)
    ) {
      const day = cursor.getUTCDay();
      if (day === 0 || day === 6) continue; // skip weekends — IDX is Mon–Fri
      const bar = genBar(ticker, cursor, prevClose);
      out.push(bar);
      prevClose = bar.close;
    }
    return out;
  }
}

export const dummyAdapter = new DummyAdapter();
