import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users';

export const formulaCategoryEnum = pgEnum('formula_category', [
  'fundamental',
  'technical',
  'custom',
]);
export const formulaOutputFormatEnum = pgEnum('formula_output_format', [
  'multiplier',
  'percent',
  'idr',
]);

export const formulas = pgTable(
  'formulas',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    // null for built-in public formulas (plan §9: Graham, Piotroski, …)
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    expression: text('expression').notNull(),
    category: formulaCategoryEnum('category').notNull().default('custom'),
    outputFormat: formulaOutputFormatEnum('output_format').notNull().default('multiplier'),
    isPublic: boolean('is_public').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('formulas_user_idx').on(t.userId)],
);

export type Formula = typeof formulas.$inferSelect;
export type NewFormula = typeof formulas.$inferInsert;
export type FormulaCategory = (typeof formulaCategoryEnum.enumValues)[number];
export type FormulaOutputFormat = (typeof formulaOutputFormatEnum.enumValues)[number];
