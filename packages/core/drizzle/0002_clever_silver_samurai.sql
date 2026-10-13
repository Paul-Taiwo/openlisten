ALTER TABLE "mentions" ADD COLUMN "alerts_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "alerts_queued_at" timestamp with time zone;