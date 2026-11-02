ALTER TABLE "keyword_suggestions" ADD COLUMN "evidence" jsonb;--> statement-breakpoint
ALTER TABLE "keyword_suggestions" ADD COLUMN "suggested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "suggested_at" timestamp with time zone;