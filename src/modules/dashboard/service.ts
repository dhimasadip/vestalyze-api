import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { aiSignals } from '../../db/schema/ai-signals';
import { latestQuotes } from '../../db/schema/latest-quotes';
import { newsArticles } from '../../db/schema/news-articles';
import { sectors } from '../../db/schema/sectors';
import { tickers } from '../../db/schema/tickers';
import { quoteSnapshots } from '../../services/market-data/snapshots';
import {
  applyQuoteDelay,
  loadDelayedQuoteSnapshots,
  type DelayedQuoteView,
} from '../../utils/delay-shift';
import type { UserPlan } from '../../db/schema/users';

export interface MarketBreadth {
  advancing: number;
  declining: number;
  unchanged: number;
  total: number;
}

export interface SectorPerformance {
  code: string;
  name: string;
  avgChangePercent: number;
  tickerCount: number;
}

export interface DashboardMover {
  ticker: string;
  name: string;
  quote: DelayedQuoteView;
}

export interface AiSignalTeaser {
  ticker: string;
  signal: 'bullish' | 'neutral' | 'bearish';
  strength: number;
  signalDate: string;
}

export interface NewsTeaser {
  id: string;
  source: string;
  url: string;
  publishedAt: string;
  title: string;
  summary: string | null;
  relatedTickers: string[];
}

export interface DashboardView {
  breadth: MarketBreadth;
  sectorPerformance: SectorPerformance[];
  topGainers: DashboardMover[];
  topLosers: DashboardMover[];
  aiSignals: AiSignalTeaser[];
  news: NewsTeaser[];
}

async function computeBreadth(): Promise<MarketBreadth> {
  const rows = await db
    .select({
      advancing: sql<number>`count(*) filter (where ${latestQuotes.changePercent} > 0)::int`,
      declining: sql<number>`count(*) filter (where ${latestQuotes.changePercent} < 0)::int`,
      unchanged: sql<number>`count(*) filter (where ${latestQuotes.changePercent} = 0)::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(latestQuotes);
  const r = rows[0] ?? { advancing: 0, declining: 0, unchanged: 0, total: 0 };
  return r;
}

async function computeSectorPerformance(): Promise<SectorPerformance[]> {
  const rows = await db
    .select({
      code: sectors.code,
      name: sectors.name,
      avgChangePercent: sql<number>`coalesce(avg(${latestQuotes.changePercent}), 0)`,
      tickerCount: sql<number>`count(${tickers.ticker})::int`,
    })
    .from(sectors)
    .leftJoin(tickers, eq(tickers.sectorCode, sectors.code))
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, tickers.ticker))
    .groupBy(sectors.code, sectors.name)
    .orderBy(sql`avg(${latestQuotes.changePercent}) desc nulls last`);
  return rows.map((r) => ({
    code: r.code,
    name: r.name,
    avgChangePercent: Number(r.avgChangePercent ?? 0),
    tickerCount: r.tickerCount ?? 0,
  }));
}

async function topMovers(
  direction: 'up' | 'down',
  limit: number,
  plan: UserPlan,
): Promise<DashboardMover[]> {
  const condition =
    direction === 'up' ? gt(latestQuotes.changePercent, 0) : lt(latestQuotes.changePercent, 0);
  const order =
    direction === 'up' ? desc(latestQuotes.changePercent) : sql`${latestQuotes.changePercent} asc`;

  const rows = await db
    .select({ ticker: tickers, quote: latestQuotes })
    .from(latestQuotes)
    .innerJoin(tickers, eq(tickers.ticker, latestQuotes.ticker))
    .where(and(condition, eq(tickers.isActive, true)))
    .orderBy(order)
    .limit(limit);

  const tickerSymbols = rows.map((r) => r.ticker.ticker);
  const snapshotMap = await loadDelayedQuoteSnapshots(tickerSymbols, plan, quoteSnapshots);

  return rows.map((r) => ({
    ticker: r.ticker.ticker,
    name: r.ticker.name,
    quote: applyQuoteDelay(
      {
        ts: r.quote.ts,
        price: r.quote.price,
        changeAbs: r.quote.changeAbs,
        changePercent: r.quote.changePercent,
        volume: r.quote.volume,
        mktCap: r.quote.mktCap,
      },
      plan,
      { snapshot: snapshotMap.get(r.ticker.ticker) ?? null },
    ),
  }));
}

async function latestAiSignals(limit: number): Promise<AiSignalTeaser[]> {
  const rows = await db
    .select({
      ticker: aiSignals.ticker,
      signal: aiSignals.signal,
      strength: aiSignals.strength,
      signalDate: aiSignals.signalDate,
    })
    .from(aiSignals)
    .orderBy(desc(aiSignals.signalDate), desc(aiSignals.strength))
    .limit(limit);
  return rows.map((r) => ({
    ticker: r.ticker,
    signal: r.signal,
    strength: r.strength,
    signalDate: r.signalDate,
  }));
}

async function recentNews(limit: number): Promise<NewsTeaser[]> {
  const rows = await db
    .select({
      id: newsArticles.id,
      source: newsArticles.source,
      url: newsArticles.url,
      publishedAt: newsArticles.publishedAt,
      title: newsArticles.title,
      summary: newsArticles.summary,
      relatedTickers: newsArticles.relatedTickers,
    })
    .from(newsArticles)
    .orderBy(desc(newsArticles.publishedAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    url: r.url,
    publishedAt: r.publishedAt.toISOString(),
    title: r.title,
    summary: r.summary,
    relatedTickers: r.relatedTickers,
  }));
}

export async function getDashboard(plan: UserPlan): Promise<DashboardView> {
  const [breadth, sectorPerformance, topGainers, topLosers, aiTeasers, news] = await Promise.all([
    computeBreadth(),
    computeSectorPerformance(),
    topMovers('up', 5, plan),
    topMovers('down', 5, plan),
    latestAiSignals(5),
    recentNews(8),
  ]);
  return { breadth, sectorPerformance, topGainers, topLosers, aiSignals: aiTeasers, news };
}
