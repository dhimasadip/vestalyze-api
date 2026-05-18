import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/*.ts',
  out: './src/db/migrations',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://vestalyze:vestalyze@localhost:5432/vestalyze',
  },
  casing: 'snake_case',
  strict: true,
  verbose: true,
});
