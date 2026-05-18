CREATE TABLE IF NOT EXISTS "sectors" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"parent_code" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tickers" (
	"ticker" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sector_code" text,
	"sub_sector" text,
	"listing_date" date,
	"lot_size" integer DEFAULT 100 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ohlcv" (
	"ticker" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"open" double precision NOT NULL,
	"high" double precision NOT NULL,
	"low" double precision NOT NULL,
	"close" double precision NOT NULL,
	"volume" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ohlcv_ticker_ts_pk" PRIMARY KEY("ticker","ts")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "latest_quotes" (
	"ticker" text PRIMARY KEY NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"price" double precision NOT NULL,
	"change_abs" double precision DEFAULT 0 NOT NULL,
	"change_percent" double precision DEFAULT 0 NOT NULL,
	"volume" bigint DEFAULT 0 NOT NULL,
	"mkt_cap" double precision
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "news_articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"raw_excerpt" text,
	"related_tickers" text[] DEFAULT '{}'::text[] NOT NULL,
	"language" text DEFAULT 'id' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "news_articles_url_unique" UNIQUE("url")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "tickers" ADD CONSTRAINT "tickers_sector_code_sectors_code_fk" FOREIGN KEY ("sector_code") REFERENCES "public"."sectors"("code") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "latest_quotes" ADD CONSTRAINT "latest_quotes_ticker_tickers_ticker_fk" FOREIGN KEY ("ticker") REFERENCES "public"."tickers"("ticker") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tickers_sector_idx" ON "tickers" USING btree ("sector_code");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ohlcv_ticker_ts_brin_idx" ON "ohlcv" USING brin ("ticker","ts");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "news_related_tickers_gin_idx" ON "news_articles" USING gin ("related_tickers");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "news_published_at_idx" ON "news_articles" USING btree ("published_at");--> statement-breakpoint

-- TimescaleDB: convert ohlcv into a weekly-chunked hypertable per plan §5.2 / §10 Phase 2.
-- The extension is bundled with the timescale/timescaledb image; CREATE EXTENSION is idempotent.
CREATE EXTENSION IF NOT EXISTS timescaledb;--> statement-breakpoint
SELECT create_hypertable(
  'ohlcv',
  'ts',
  chunk_time_interval => INTERVAL '7 days',
  if_not_exists => TRUE,
  migrate_data => TRUE
);--> statement-breakpoint

-- Compress chunks older than 30 days (plan §5.2). Safe to re-run.
ALTER TABLE ohlcv SET (
  timescaledb.compress,
  timescaledb.compress_segmentby = 'ticker',
  timescaledb.compress_orderby = 'ts DESC'
);--> statement-breakpoint
SELECT add_compression_policy('ohlcv', INTERVAL '30 days', if_not_exists => TRUE);