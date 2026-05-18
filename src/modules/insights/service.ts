import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { aiSignals } from '../../db/schema/ai-signals';
import { tickers } from '../../db/schema/tickers';
import { HttpError } from '../../utils/http-error';

export interface InsightView {
  ticker: string;
  name: string;
  history: Array<{
    signalDate: string;
    signal: 'bullish' | 'neutral' | 'bearish';
    strength: number;
    reason: string | null;
    modelVersion: string | null;
    generatedAt: string;
  }>;
  latest: InsightView['history'][number] | null;
}

export async function getInsightsForTicker(tickerSymbol: string): Promise<InsightView> {
  const ticker = tickerSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,8}$/.test(ticker)) {
    throw HttpError.badRequest('INVALID_TICKER', 'Format ticker tidak valid');
  }
  const tRows = await db
    .select({ ticker: tickers.ticker, name: tickers.name })
    .from(tickers)
    .where(eq(tickers.ticker, ticker))
    .limit(1);
  const meta = tRows[0];
  if (!meta) throw HttpError.notFound('Ticker');

  const rows = await db
    .select()
    .from(aiSignals)
    .where(eq(aiSignals.ticker, ticker))
    .orderBy(desc(aiSignals.signalDate))
    .limit(30);

  const history = rows.map((r) => ({
    signalDate: r.signalDate,
    signal: r.signal,
    strength: r.strength,
    reason: r.reason,
    modelVersion: r.modelVersion,
    generatedAt: r.generatedAt.toISOString(),
  }));
  return {
    ticker: meta.ticker,
    name: meta.name,
    history,
    latest: history[0] ?? null,
  };
}
