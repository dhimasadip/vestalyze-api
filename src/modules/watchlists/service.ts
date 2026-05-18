import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client';
import { latestQuotes } from '../../db/schema/latest-quotes';
import { tickers } from '../../db/schema/tickers';
import {
  watchlistTickers,
  watchlists,
  type Watchlist,
  type WatchlistTicker,
} from '../../db/schema/watchlists';
import type { UserPlan } from '../../db/schema/users';
import { HttpError } from '../../utils/http-error';
import { TIER_WATCHLIST_LIMITS } from '../../utils/tier-limits';
import { quoteSnapshots } from '../../services/market-data/snapshots';
import type { QuoteSnapshot } from '../../services/market-data/snapshots';
import {
  applyQuoteDelay,
  loadDelayedQuoteSnapshots,
  type DelayedQuoteView,
} from '../../utils/delay-shift';

export interface WatchlistEntryView {
  ticker: string;
  name: string;
  position: number;
  addedAt: string;
  quote: DelayedQuoteView | null;
}

export interface WatchlistView {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  tickers: WatchlistEntryView[];
}

async function loadWatchlistsForUser(userId: string): Promise<Watchlist[]> {
  return db
    .select()
    .from(watchlists)
    .where(eq(watchlists.userId, userId))
    .orderBy(asc(watchlists.sortOrder), asc(watchlists.createdAt));
}

function groupBy(
  rows: Array<{
    watchlistId: string;
    position: number;
    addedAt: Date;
    ticker: { ticker: string; name: string };
    quote: {
      ts: Date;
      price: number;
      changeAbs: number;
      changePercent: number;
      volume: number;
      mktCap: number | null;
    } | null;
  }>,
  plan: UserPlan,
  snapshotMap: Map<string, QuoteSnapshot>,
): Map<string, WatchlistEntryView[]> {
  const out = new Map<string, WatchlistEntryView[]>();
  for (const r of rows) {
    const entry: WatchlistEntryView = {
      ticker: r.ticker.ticker,
      name: r.ticker.name,
      position: r.position,
      addedAt: r.addedAt.toISOString(),
      quote: r.quote
        ? applyQuoteDelay(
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
          )
        : null,
    };
    const bucket = out.get(r.watchlistId) ?? [];
    bucket.push(entry);
    out.set(r.watchlistId, bucket);
  }
  for (const list of out.values()) {
    list.sort((a, b) => a.position - b.position || a.ticker.localeCompare(b.ticker));
  }
  return out;
}

export async function listWatchlists(userId: string, plan: UserPlan): Promise<WatchlistView[]> {
  const lists = await loadWatchlistsForUser(userId);
  if (lists.length === 0) return [];

  const rows = await db
    .select({
      watchlistId: watchlistTickers.watchlistId,
      position: watchlistTickers.position,
      addedAt: watchlistTickers.addedAt,
      ticker: tickers,
      quote: latestQuotes,
    })
    .from(watchlistTickers)
    .innerJoin(tickers, eq(tickers.ticker, watchlistTickers.ticker))
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, watchlistTickers.ticker))
    .where(
      inArray(
        watchlistTickers.watchlistId,
        lists.map((l) => l.id),
      ),
    );

  const tickerSymbols = Array.from(new Set(rows.map((r) => r.ticker.ticker)));
  const snapshotMap = await loadDelayedQuoteSnapshots(tickerSymbols, plan, quoteSnapshots);
  const grouped = groupBy(rows, plan, snapshotMap);
  return lists.map((l) => ({
    id: l.id,
    name: l.name,
    sortOrder: l.sortOrder,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
    tickers: grouped.get(l.id) ?? [],
  }));
}

async function findUserList(userId: string, listId: string): Promise<Watchlist> {
  const rows = await db
    .select()
    .from(watchlists)
    .where(and(eq(watchlists.id, listId), eq(watchlists.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw HttpError.notFound('Watchlist');
  return row;
}

export async function createWatchlist(
  userId: string,
  plan: UserPlan,
  input: { name: string; sortOrder?: number },
): Promise<Watchlist> {
  const limit = TIER_WATCHLIST_LIMITS[plan].lists;
  const existing = await db
    .select({ c: count() })
    .from(watchlists)
    .where(eq(watchlists.userId, userId));
  if ((existing[0]?.c ?? 0) >= limit) {
    throw new HttpError(
      403,
      'WATCHLIST_LIMIT_EXCEEDED',
      `Plan ${plan} maksimal ${limit} watchlist`,
      { limit, plan },
    );
  }
  const inserted = await db
    .insert(watchlists)
    .values({ userId, name: input.name, sortOrder: input.sortOrder ?? 0 })
    .returning();
  const row = inserted[0];
  if (!row) throw new Error('Failed to insert watchlist');
  return row;
}

export async function updateWatchlist(
  userId: string,
  listId: string,
  patch: { name?: string; sortOrder?: number },
): Promise<Watchlist> {
  await findUserList(userId, listId);
  const updated = await db
    .update(watchlists)
    .set({
      name: patch.name,
      sortOrder: patch.sortOrder,
      updatedAt: new Date(),
    })
    .where(and(eq(watchlists.id, listId), eq(watchlists.userId, userId)))
    .returning();
  const row = updated[0];
  if (!row) throw HttpError.notFound('Watchlist');
  return row;
}

export async function deleteWatchlist(userId: string, listId: string): Promise<void> {
  const rows = await db
    .delete(watchlists)
    .where(and(eq(watchlists.id, listId), eq(watchlists.userId, userId)))
    .returning({ id: watchlists.id });
  if (rows.length === 0) throw HttpError.notFound('Watchlist');
}

export async function addTicker(
  userId: string,
  plan: UserPlan,
  listId: string,
  input: { ticker: string; position?: number },
): Promise<WatchlistTicker> {
  await findUserList(userId, listId);
  const ticker = input.ticker.trim().toUpperCase();
  const tickerExists = await db
    .select({ t: tickers.ticker })
    .from(tickers)
    .where(eq(tickers.ticker, ticker))
    .limit(1);
  if (tickerExists.length === 0) throw HttpError.notFound('Ticker');

  const existing = await db
    .select({ c: count() })
    .from(watchlistTickers)
    .where(eq(watchlistTickers.watchlistId, listId));
  const limit = TIER_WATCHLIST_LIMITS[plan].tickersPerList;
  if ((existing[0]?.c ?? 0) >= limit) {
    throw new HttpError(
      403,
      'WATCHLIST_TICKER_LIMIT_EXCEEDED',
      `Plan ${plan} maksimal ${limit} ticker per watchlist`,
      { limit, plan },
    );
  }

  const inserted = await db
    .insert(watchlistTickers)
    .values({ watchlistId: listId, ticker, position: input.position ?? 0 })
    .onConflictDoNothing()
    .returning();
  if (inserted.length === 0) {
    throw new HttpError(409, 'TICKER_ALREADY_IN_WATCHLIST', `${ticker} sudah ada di watchlist ini`);
  }
  await db.update(watchlists).set({ updatedAt: new Date() }).where(eq(watchlists.id, listId));
  return inserted[0]!;
}

export async function removeTicker(userId: string, listId: string, ticker: string): Promise<void> {
  await findUserList(userId, listId);
  const upper = ticker.trim().toUpperCase();
  const rows = await db
    .delete(watchlistTickers)
    .where(and(eq(watchlistTickers.watchlistId, listId), eq(watchlistTickers.ticker, upper)))
    .returning({ ticker: watchlistTickers.ticker });
  if (rows.length === 0) throw HttpError.notFound('Ticker pada watchlist');
  await db.update(watchlists).set({ updatedAt: new Date() }).where(eq(watchlists.id, listId));
}
