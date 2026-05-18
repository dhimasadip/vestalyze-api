import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client';
import { financialHealthScores } from '../../db/schema/financial-health-scores';
import { latestQuotes } from '../../db/schema/latest-quotes';
import { tickers } from '../../db/schema/tickers';
import { valuationCache } from '../../db/schema/valuation-cache';
import type { UserPlan } from '../../db/schema/users';
import { quoteSnapshots } from '../../services/market-data/snapshots';
import {
  applyQuoteDelay,
  loadDelayedQuoteSnapshots,
  type DelayedQuoteView,
} from '../../utils/delay-shift';
import { HttpError } from '../../utils/http-error';
import { TIER_COMPARISON_LIMITS } from '../../utils/tier-limits';
import { COMPARISON_PRESETS, type ComparisonMetricDef, type ComparisonPreset } from './presets';

export interface ComparisonRow {
  ticker: string;
  name: string;
  sectorCode: string | null;
  quote: DelayedQuoteView | null;
  metrics: Record<string, number | string | null>;
}

export interface ComparisonResult {
  preset: ComparisonPreset;
  metrics: ComparisonMetricDef[];
  rows: ComparisonRow[];
}

export interface ComparisonInput {
  tickers: string[];
  preset?: ComparisonPreset;
}

function metricValue(
  def: ComparisonMetricDef,
  src: {
    quote: { price: number; changePercent: number; mktCap: number | null } | null;
    valuation: Record<string, unknown> | null;
    health: Record<string, unknown> | null;
  },
): number | null {
  const bag =
    def.source === 'quote' ? src.quote : def.source === 'valuation' ? src.valuation : src.health;
  if (!bag) return null;
  const value = (bag as Record<string, unknown>)[def.field];
  return typeof value === 'number' ? value : null;
}

export async function runComparison(
  input: ComparisonInput,
  plan: UserPlan,
): Promise<ComparisonResult> {
  const limit = TIER_COMPARISON_LIMITS[plan];
  const unique = Array.from(new Set(input.tickers.map((t) => t.trim().toUpperCase())));
  if (unique.length === 0) {
    throw HttpError.badRequest('NO_TICKERS', 'Minimal pilih satu ticker untuk comparison');
  }
  if (unique.length > limit) {
    throw new HttpError(
      403,
      'TIER_LIMIT_EXCEEDED',
      `Plan ${plan} maksimal membandingkan ${limit} ticker (request ${unique.length}).`,
      { limit, plan, requested: unique.length },
    );
  }

  const preset: ComparisonPreset = input.preset ?? 'generic';
  const metricDefs = COMPARISON_PRESETS[preset];
  if (!metricDefs) {
    throw HttpError.badRequest('UNKNOWN_PRESET', `Preset ${preset} tidak dikenal`);
  }

  const baseRows = await db
    .select({ ticker: tickers, quote: latestQuotes, valuation: valuationCache })
    .from(tickers)
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, tickers.ticker))
    .leftJoin(valuationCache, eq(valuationCache.ticker, tickers.ticker))
    .where(inArray(tickers.ticker, unique));

  const found = new Set(baseRows.map((r) => r.ticker.ticker));
  const missing = unique.filter((t) => !found.has(t));
  if (missing.length > 0) {
    throw new HttpError(404, 'TICKERS_NOT_FOUND', `Ticker tidak ditemukan: ${missing.join(', ')}`);
  }

  // Latest financial-health row per ticker (one query, then group by ticker).
  const healthRows = await db
    .select()
    .from(financialHealthScores)
    .where(inArray(financialHealthScores.ticker, unique))
    .orderBy(desc(financialHealthScores.periodEnd));
  const healthByTicker = new Map<string, (typeof healthRows)[number]>();
  for (const h of healthRows) {
    if (!healthByTicker.has(h.ticker)) healthByTicker.set(h.ticker, h);
  }

  const byTicker = new Map<string, (typeof baseRows)[number]>();
  for (const r of baseRows) byTicker.set(r.ticker.ticker, r);

  const snapshotMap = await loadDelayedQuoteSnapshots(unique, plan, quoteSnapshots);

  const rows: ComparisonRow[] = unique.map((t) => {
    const r = byTicker.get(t)!;
    const health = healthByTicker.get(t) ?? null;
    const quote: DelayedQuoteView | null = r.quote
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
          { snapshot: snapshotMap.get(t) ?? null },
        )
      : null;
    const metrics: Record<string, number | string | null> = {};
    for (const def of metricDefs) {
      metrics[def.key] = metricValue(def, {
        quote: r.quote
          ? { price: r.quote.price, changePercent: r.quote.changePercent, mktCap: r.quote.mktCap }
          : null,
        valuation: r.valuation as Record<string, unknown> | null,
        health: health as Record<string, unknown> | null,
      });
    }
    return {
      ticker: r.ticker.ticker,
      name: r.ticker.name,
      sectorCode: r.ticker.sectorCode,
      quote,
      metrics,
    };
  });

  return { preset, metrics: metricDefs, rows };
}
