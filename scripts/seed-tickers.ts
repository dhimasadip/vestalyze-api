import { sql } from 'drizzle-orm';
import { closeDb, db } from '../src/db/client';
import { latestQuotes } from '../src/db/schema/latest-quotes';
import { ohlcv } from '../src/db/schema/ohlcv';
import { sectors } from '../src/db/schema/sectors';
import { tickers } from '../src/db/schema/tickers';
import { dummyAdapter } from '../src/services/market-data/dummy-adapter';

// 11 sektor IDX-IC (plan §5.2 references "Hardcode 10 sektor IDX-IC" — IDX official list is 11).
const IDX_IC_SECTORS = [
  { code: 'IDXENERGY', name: 'Energy' },
  { code: 'IDXBASIC', name: 'Basic Materials' },
  { code: 'IDXINDUST', name: 'Industrials' },
  { code: 'IDXNONCYC', name: 'Consumer Non-Cyclicals' },
  { code: 'IDXCYCLIC', name: 'Consumer Cyclicals' },
  { code: 'IDXHEALTH', name: 'Healthcare' },
  { code: 'IDXFINANCE', name: 'Financials' },
  { code: 'IDXPROPERT', name: 'Properties & Real Estate' },
  { code: 'IDXTECHNO', name: 'Technology' },
  { code: 'IDXINFRA', name: 'Infrastructure' },
  { code: 'IDXTRANS', name: 'Transportation & Logistics' },
] as const;

// Representative subset of IDX tickers (LQ45 + popular). Full 800+ catalog import
// is a Phase 2 follow-up (see CLAUDE.md "Known Phase 2 gaps").
const SAMPLE_TICKERS = [
  { ticker: 'BBCA', name: 'Bank Central Asia Tbk', sector: 'IDXFINANCE' },
  { ticker: 'BBRI', name: 'Bank Rakyat Indonesia (Persero) Tbk', sector: 'IDXFINANCE' },
  { ticker: 'BMRI', name: 'Bank Mandiri (Persero) Tbk', sector: 'IDXFINANCE' },
  { ticker: 'BBNI', name: 'Bank Negara Indonesia (Persero) Tbk', sector: 'IDXFINANCE' },
  { ticker: 'TLKM', name: 'Telkom Indonesia (Persero) Tbk', sector: 'IDXINFRA' },
  { ticker: 'ASII', name: 'Astra International Tbk', sector: 'IDXCYCLIC' },
  { ticker: 'UNVR', name: 'Unilever Indonesia Tbk', sector: 'IDXNONCYC' },
  { ticker: 'GOTO', name: 'GoTo Gojek Tokopedia Tbk', sector: 'IDXTECHNO' },
  { ticker: 'ICBP', name: 'Indofood CBP Sukses Makmur Tbk', sector: 'IDXNONCYC' },
  { ticker: 'INDF', name: 'Indofood Sukses Makmur Tbk', sector: 'IDXNONCYC' },
  { ticker: 'ADRO', name: 'Adaro Energy Indonesia Tbk', sector: 'IDXENERGY' },
  { ticker: 'PTBA', name: 'Bukit Asam Tbk', sector: 'IDXENERGY' },
  { ticker: 'ANTM', name: 'Aneka Tambang Tbk', sector: 'IDXBASIC' },
  { ticker: 'INCO', name: 'Vale Indonesia Tbk', sector: 'IDXBASIC' },
  { ticker: 'INTP', name: 'Indocement Tunggal Prakarsa Tbk', sector: 'IDXBASIC' },
  { ticker: 'SMGR', name: 'Semen Indonesia (Persero) Tbk', sector: 'IDXBASIC' },
  { ticker: 'KLBF', name: 'Kalbe Farma Tbk', sector: 'IDXHEALTH' },
  { ticker: 'HMSP', name: 'HM Sampoerna Tbk', sector: 'IDXNONCYC' },
  { ticker: 'GGRM', name: 'Gudang Garam Tbk', sector: 'IDXNONCYC' },
  { ticker: 'MEDC', name: 'Medco Energi Internasional Tbk', sector: 'IDXENERGY' },
  { ticker: 'AKRA', name: 'AKR Corporindo Tbk', sector: 'IDXENERGY' },
  { ticker: 'BSDE', name: 'Bumi Serpong Damai Tbk', sector: 'IDXPROPERT' },
  { ticker: 'PWON', name: 'Pakuwon Jati Tbk', sector: 'IDXPROPERT' },
  { ticker: 'CTRA', name: 'Ciputra Development Tbk', sector: 'IDXPROPERT' },
  { ticker: 'JPFA', name: 'Japfa Comfeed Indonesia Tbk', sector: 'IDXNONCYC' },
  { ticker: 'SIDO', name: 'Industri Jamu dan Farmasi Sido Muncul Tbk', sector: 'IDXHEALTH' },
  { ticker: 'AMRT', name: 'Sumber Alfaria Trijaya Tbk', sector: 'IDXNONCYC' },
  { ticker: 'BUKA', name: 'Bukalapak.com Tbk', sector: 'IDXTECHNO' },
  { ticker: 'EMTK', name: 'Elang Mahkota Teknologi Tbk', sector: 'IDXTECHNO' },
  { ticker: 'GIAA', name: 'Garuda Indonesia (Persero) Tbk', sector: 'IDXTRANS' },
  { ticker: 'ASSA', name: 'Adi Sarana Armada Tbk', sector: 'IDXTRANS' },
] as const;

const OHLCV_BACKFILL_DAYS = Number(process.env.SEED_OHLCV_DAYS ?? 90);

async function upsertSectors() {
  console.log(`Seeding ${IDX_IC_SECTORS.length} IDX-IC sectors...`);
  await db
    .insert(sectors)
    .values(IDX_IC_SECTORS.map((s) => ({ code: s.code, name: s.name })))
    .onConflictDoUpdate({
      target: sectors.code,
      set: { name: sql`excluded.name` },
    });
}

async function upsertTickers() {
  console.log(`Seeding ${SAMPLE_TICKERS.length} tickers...`);
  await db
    .insert(tickers)
    .values(
      SAMPLE_TICKERS.map((t) => ({
        ticker: t.ticker,
        name: t.name,
        sectorCode: t.sector,
        lotSize: 100,
        isActive: true,
      })),
    )
    .onConflictDoUpdate({
      target: tickers.ticker,
      set: { name: sql`excluded.name`, sectorCode: sql`excluded.sector_code` },
    });
}

async function backfillOhlcv() {
  if (OHLCV_BACKFILL_DAYS <= 0) {
    console.log('Skipping OHLCV backfill (SEED_OHLCV_DAYS=0).');
    return;
  }
  const to = new Date();
  const from = new Date(to.getTime() - OHLCV_BACKFILL_DAYS * 86_400_000);
  console.log(
    `Backfilling OHLCV via DummyAdapter for ${SAMPLE_TICKERS.length} tickers over ${OHLCV_BACKFILL_DAYS} days...`,
  );

  for (const t of SAMPLE_TICKERS) {
    const bars = await dummyAdapter.fetchOhlcv(t.ticker, from, to);
    if (bars.length === 0) continue;
    await db
      .insert(ohlcv)
      .values(
        bars.map((b) => ({
          ticker: b.ticker,
          ts: b.ts,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume,
        })),
      )
      .onConflictDoNothing();

    const quote = await dummyAdapter.fetchQuote(t.ticker);
    await db
      .insert(latestQuotes)
      .values({
        ticker: t.ticker,
        ts: quote.ts,
        price: quote.price,
        changeAbs: quote.changeAbs,
        changePercent: quote.changePercent,
        volume: quote.volume,
        mktCap: quote.mktCap ?? null,
      })
      .onConflictDoUpdate({
        target: latestQuotes.ticker,
        set: {
          ts: sql`excluded.ts`,
          price: sql`excluded.price`,
          changeAbs: sql`excluded.change_abs`,
          changePercent: sql`excluded.change_percent`,
          volume: sql`excluded.volume`,
          mktCap: sql`excluded.mkt_cap`,
        },
      });
  }
}

async function main() {
  try {
    await upsertSectors();
    await upsertTickers();
    await backfillOhlcv();
    console.log('Seed complete.');
  } catch (err) {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main();
