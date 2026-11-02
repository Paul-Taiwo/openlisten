ALTER TABLE "briefs" ADD COLUMN "data" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "briefs" ADD COLUMN "rejected_to" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "briefed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "briefs" boolean DEFAULT true NOT NULL;