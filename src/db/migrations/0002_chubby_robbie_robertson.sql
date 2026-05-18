CREATE TYPE "public"."ai_signal" AS ENUM('bullish', 'neutral', 'bearish');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_signals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticker" text NOT NULL,
	"signal_date" date NOT NULL,
	"signal" "ai_signal" NOT NULL,
	"strength" integer NOT NULL,
	"reason" text,
	"model_version" text,
	"generated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "financial_health_scores" (
	"ticker" text NOT NULL,
	"period_end" date NOT NULL,
	"profitability" double precision,
	"growth" double precision,
	"valuation" double precision,
	"liquidity" double precision,
	"dividend" double precision,
	"overall" double precision,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_health_scores_ticker_period_end_pk" PRIMARY KEY("ticker","period_end")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "screener_presets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"filters" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "valuation_cache" (
	"ticker" text PRIMARY KEY NOT NULL,
	"per" double precision,
	"pbv" double precision,
	"ev_ebitda" double precision,
	"ps_ratio" double precision,
	"badge" text,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ai_signals" ADD CONSTRAINT "ai_signals_ticker_tickers_ticker_fk" FOREIGN KEY ("ticker") REFERENCES "public"."tickers"("ticker") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "financial_health_scores" ADD CONSTRAINT "financial_health_scores_ticker_tickers_ticker_fk" FOREIGN KEY ("ticker") REFERENCES "public"."tickers"("ticker") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "screener_presets" ADD CONSTRAINT "screener_presets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "valuation_cache" ADD CONSTRAINT "valuation_cache_ticker_tickers_ticker_fk" FOREIGN KEY ("ticker") REFERENCES "public"."tickers"("ticker") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_signals_ticker_date_unique" ON "ai_signals" USING btree ("ticker","signal_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_signals_ticker_date_idx" ON "ai_signals" USING btree ("ticker","signal_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "screener_presets_user_idx" ON "screener_presets" USING btree ("user_id");