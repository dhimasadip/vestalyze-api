import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';

export const screenerPresets = pgTable(
  'screener_presets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    filters: jsonb('filters').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('screener_presets_user_idx').on(t.userId)],
);

export type ScreenerPreset = typeof screenerPresets.$inferSelect;
export type NewScreenerPreset = typeof screenerPresets.$inferInsert;
