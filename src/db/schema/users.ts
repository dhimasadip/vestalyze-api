import { pgEnum, pgTable, text, timestamp, uuid, varchar, boolean } from 'drizzle-orm/pg-core';

export const userPlanEnum = pgEnum('user_plan', ['free', 'pro', 'enterprise']);

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  fullName: text('full_name').notNull(),
  plan: userPlanEnum('plan').notNull().default('free'),
  preferredTicker: varchar('preferred_ticker', { length: 16 }),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  mfaEnabled: boolean('mfa_enabled').notNull().default(false),
  mfaSecretEncrypted: text('mfa_secret_encrypted'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type UserPlan = (typeof userPlanEnum.enumValues)[number];
