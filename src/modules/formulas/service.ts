import { and, count, desc, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { formulas, type Formula } from '../../db/schema/formulas';
import { fundamentals } from '../../db/schema/fundamentals';
import { latestQuotes } from '../../db/schema/latest-quotes';
import { tickers } from '../../db/schema/tickers';
import { valuationCache } from '../../db/schema/valuation-cache';
import type { UserPlan } from '../../db/schema/users';
import {
  buildResolver,
  compileFormula,
  evaluateAst,
  FormulaError,
  FORMULA_VARIABLES,
  type EvalResult,
  type FormulaVariable,
} from '../../utils/formula-engine';
import { HttpError } from '../../utils/http-error';
import { TIER_FORMULA_LIMITS } from '../../utils/tier-limits';

export interface FormulaView {
  id: string;
  userId: string | null;
  name: string;
  expression: string;
  category: Formula['category'];
  outputFormat: Formula['outputFormat'];
  isPublic: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

function view(f: Formula): FormulaView {
  return {
    id: f.id,
    userId: f.userId,
    name: f.name,
    expression: f.expression,
    category: f.category,
    outputFormat: f.outputFormat,
    isPublic: f.isPublic,
    version: f.version,
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  };
}

export async function listFormulas(userId: string): Promise<FormulaView[]> {
  const rows = await db
    .select()
    .from(formulas)
    .where(or(eq(formulas.userId, userId), eq(formulas.isPublic, true)) ?? sql`true`)
    .orderBy(desc(formulas.updatedAt));
  return rows.map(view);
}

export function listVariables(): FormulaVariable[] {
  return FORMULA_VARIABLES;
}

export interface CreateFormulaInput {
  name: string;
  expression: string;
  category?: Formula['category'];
  outputFormat?: Formula['outputFormat'];
}

export async function createFormula(
  userId: string,
  plan: UserPlan,
  input: CreateFormulaInput,
): Promise<FormulaView> {
  // Validate expression eagerly — surfaces tokenizer/parser errors at create-time.
  try {
    compileFormula(input.expression);
  } catch (err) {
    if (err instanceof FormulaError) {
      throw HttpError.badRequest('INVALID_FORMULA', err.message);
    }
    throw err;
  }

  const limit = TIER_FORMULA_LIMITS[plan];
  const existing = await db
    .select({ c: count() })
    .from(formulas)
    .where(eq(formulas.userId, userId));
  if ((existing[0]?.c ?? 0) >= limit) {
    throw new HttpError(
      403,
      'FORMULA_LIMIT_EXCEEDED',
      `Plan ${plan} maksimal ${limit} formula`,
      { limit, plan },
    );
  }

  const inserted = await db
    .insert(formulas)
    .values({
      userId,
      name: input.name,
      expression: input.expression,
      category: input.category ?? 'custom',
      outputFormat: input.outputFormat ?? 'multiplier',
    })
    .returning();
  const row = inserted[0];
  if (!row) throw new Error('Failed to create formula');
  return view(row);
}

export interface UpdateFormulaInput {
  name?: string;
  expression?: string;
  category?: Formula['category'];
  outputFormat?: Formula['outputFormat'];
}

export async function updateFormula(
  userId: string,
  formulaId: string,
  patch: UpdateFormulaInput,
): Promise<FormulaView> {
  if (patch.expression !== undefined) {
    try {
      compileFormula(patch.expression);
    } catch (err) {
      if (err instanceof FormulaError) {
        throw HttpError.badRequest('INVALID_FORMULA', err.message);
      }
      throw err;
    }
  }

  const updated = await db
    .update(formulas)
    .set({
      name: patch.name,
      expression: patch.expression,
      category: patch.category,
      outputFormat: patch.outputFormat,
      version: sql`${formulas.version} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(formulas.id, formulaId), eq(formulas.userId, userId)))
    .returning();
  const row = updated[0];
  if (!row) throw HttpError.notFound('Formula');
  return view(row);
}

export async function deleteFormula(userId: string, formulaId: string): Promise<void> {
  const rows = await db
    .delete(formulas)
    .where(and(eq(formulas.id, formulaId), eq(formulas.userId, userId)))
    .returning({ id: formulas.id });
  if (rows.length === 0) throw HttpError.notFound('Formula');
}

export interface TestFormulaResult {
  ticker: string;
  value: number | null;
  missing: string[];
  outputFormat: Formula['outputFormat'];
  reason: string | null;
}

export async function testFormula(
  userId: string,
  formulaId: string,
  tickerSymbol: string,
): Promise<TestFormulaResult> {
  const rows = await db
    .select()
    .from(formulas)
    .where(
      and(
        eq(formulas.id, formulaId),
        or(eq(formulas.userId, userId), eq(formulas.isPublic, true), isNull(formulas.userId)) ??
          sql`true`,
      ),
    )
    .limit(1);
  const formula = rows[0];
  if (!formula) throw HttpError.notFound('Formula');

  const ticker = tickerSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,8}$/.test(ticker)) {
    throw HttpError.badRequest('INVALID_TICKER', 'Format ticker tidak valid');
  }

  const baseRows = await db
    .select({
      ticker: tickers.ticker,
      quote: latestQuotes,
      valuation: valuationCache,
    })
    .from(tickers)
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, tickers.ticker))
    .leftJoin(valuationCache, eq(valuationCache.ticker, tickers.ticker))
    .where(eq(tickers.ticker, ticker))
    .limit(1);
  const row = baseRows[0];
  if (!row) throw HttpError.notFound('Ticker');

  const fundamentalRows = await db
    .select()
    .from(fundamentals)
    .where(eq(fundamentals.ticker, ticker))
    .orderBy(desc(fundamentals.periodEnd))
    .limit(1);
  const fundamentalRow = fundamentalRows[0] ?? null;

  const resolver = buildResolver({
    quote: row.quote
      ? {
          price: row.quote.price,
          changePercent: row.quote.changePercent,
          volume: row.quote.volume,
          mktCap: row.quote.mktCap,
        }
      : null,
    valuation: row.valuation
      ? {
          per: row.valuation.per,
          pbv: row.valuation.pbv,
          evEbitda: row.valuation.evEbitda,
          psRatio: row.valuation.psRatio,
        }
      : null,
    fundamental: fundamentalRow
      ? {
          eps: fundamentalRow.eps,
          netIncome: fundamentalRow.netIncome,
          revenue: fundamentalRow.revenue,
          grossProfit: fundamentalRow.grossProfit,
          operatingIncome: fundamentalRow.operatingIncome,
          equity: fundamentalRow.equity,
          totalAssets: fundamentalRow.totalAssets,
          totalDebt: fundamentalRow.totalDebt,
          currentAssets: fundamentalRow.currentAssets,
          currentLiabilities: fundamentalRow.currentLiabilities,
          ocf: fundamentalRow.ocf,
          dividendPerShare: fundamentalRow.dividendPerShare,
        }
      : null,
  });

  let result: EvalResult;
  try {
    const { ast } = compileFormula(formula.expression);
    result = evaluateAst(ast, resolver);
  } catch (err) {
    if (err instanceof FormulaError) {
      throw HttpError.badRequest('INVALID_FORMULA', err.message);
    }
    throw err;
  }

  const reason =
    result.value === null && result.missing.length > 0
      ? `Variable ${result.missing.join(', ')} missing`
      : null;

  return {
    ticker,
    value: result.value,
    missing: result.missing,
    outputFormat: formula.outputFormat,
    reason,
  };
}
