import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const newsArticles = pgTable(
  'news_articles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    source: text('source').notNull(),
    url: text('url').notNull().unique(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
    title: text('title').notNull(),
    summary: text('summary'),
    rawExcerpt: text('raw_excerpt'),
    relatedTickers: text('related_tickers')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    language: text('language').notNull().default('id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('news_related_tickers_gin_idx').using('gin', t.relatedTickers),
    index('news_published_at_idx').on(t.publishedAt),
  ],
);

export type NewsArticle = typeof newsArticles.$inferSelect;
