ALTER TABLE "mentions" ADD COLUMN "duplicate_of" uuid;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "classify_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "classify_queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "poll_generation" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_duplicate_of_mentions_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."mentions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mentions_project_content_hash" ON "mentions" USING btree ("project_id","content_hash");