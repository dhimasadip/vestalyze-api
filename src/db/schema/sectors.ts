import { pgTable, text } from 'drizzle-orm/pg-core';

export const sectors = pgTable('sectors', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  parentCode: text('parent_code'),
});

export type Sector = typeof sectors.$inferSelect;
