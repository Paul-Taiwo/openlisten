ALTER TABLE "sources" ALTER COLUMN "poll_interval_minutes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "secrets" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "options" jsonb DEFAULT '{}'::jsonb NOT NULL;