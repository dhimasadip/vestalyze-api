import { boolean, date, index, integer, pgTable, text } from 'drizzle-orm/pg-core';
import { sectors } from './sectors';

export const tickers = pgTable(
  'tickers',
  {
    ticker: text('ticker').primaryKey(),
    name: text('name').notNull(),
    sectorCode: text('sector_code').references(() => sectors.code),
    subSector: text('sub_sector'),
    listingDate: date('listing_date', { mode: 'string' }),
    lotSize: integer('lot_size').notNull().default(100),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [index('tickers_sector_idx').on(t.sectorCode)],
);

export type Ticker = typeof tickers.$inferSelect;
export type NewTicker = typeof tickers.$inferInsert;
