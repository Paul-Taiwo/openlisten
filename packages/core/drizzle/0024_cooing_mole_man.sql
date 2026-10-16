CREATE TABLE "batch_executions" (
	"family" text NOT NULL,
	"batch_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"token" uuid NOT NULL,
	"state" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "batch_executions_family_batch_id_pk" PRIMARY KEY("family","batch_id"),
	CONSTRAINT "batch_executions_family" CHECK ("batch_executions"."family" in ('classify', 'alerts')),
	CONSTRAINT "batch_executions_state" CHECK ("batch_executions"."state" in ('running', 'finished', 'uncertain')),
	CONSTRAINT "batch_executions_generation" CHECK ("batch_executions"."generation" >= 1)
);
--> statement-breakpoint
CREATE TABLE "project_job_heads" (
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"next_generation" integer DEFAULT 1 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"last_failed_generation" integer DEFAULT 0 NOT NULL,
	"blocked_at" timestamp with time zone,
	"blocked_reason" text,
	CONSTRAINT "project_job_heads_project_id_kind_pk" PRIMARY KEY("project_id","kind"),
	CONSTRAINT "project_job_heads_kind" CHECK ("project_job_heads"."kind" in ('build', 'deliver', 'spike', 'suggest')),
	CONSTRAINT "project_job_heads_failures" CHECK ("project_job_heads"."failures" >= 0),
	CONSTRAINT "project_job_heads_generations" CHECK ("project_job_heads"."next_generation" >= 1 and "project_job_heads"."last_failed_generation" >= 0),
	CONSTRAINT "project_job_heads_blocked" CHECK (("project_job_heads"."blocked_at" is null) = ("project_job_heads"."blocked_reason" is null) and ("project_job_heads"."blocked_reason" is null or "project_job_heads"."blocked_reason" in ('quarantined', 'uncertain')))
);
--> statement-breakpoint
CREATE TABLE "project_job_runs" (
	"occurrence_id" text PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"generation" integer NOT NULL,
	"token" uuid,
	"state" text NOT NULL,
	"disposition" text,
	"failed_at" timestamp with time zone,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "project_job_runs_kind" CHECK ("project_job_runs"."kind" in ('build', 'deliver', 'spike', 'suggest')),
	CONSTRAINT "project_job_runs_state" CHECK ("project_job_runs"."state" in ('reserved', 'running', 'retrying', 'succeeded', 'stopped', 'stale', 'failed_provider', 'failed_other', 'uncertain', 'cancelled')),
	CONSTRAINT "project_job_runs_disposition" CHECK ("project_job_runs"."disposition" is null or "project_job_runs"."disposition" in ('released', 'quarantined')),
	CONSTRAINT "project_job_runs_generation" CHECK ("project_job_runs"."generation" >= 1)
);
--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "classify_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "classify_failed_batch" uuid;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "classify_held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "classify_held_reason" text;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "alerts_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "alerts_failed_batch" uuid;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "alerts_held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mentions" ADD COLUMN "alerts_held_reason" text;--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "created_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "batch_executions" ADD CONSTRAINT "batch_executions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_job_heads" ADD CONSTRAINT "project_job_heads_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_job_runs" ADD CONSTRAINT "project_job_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "batch_executions_state_updated" ON "batch_executions" USING btree ("state","updated_at");--> statement-breakpoint
CREATE INDEX "project_job_runs_project_kind" ON "project_job_runs" USING btree ("project_id","kind","generation");--> statement-breakpoint
CREATE INDEX "project_job_runs_state_updated" ON "project_job_runs" USING btree ("state","updated_at");--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_classify_failures" CHECK ("mentions"."classify_failures" >= 0);--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_alerts_failures" CHECK ("mentions"."alerts_failures" >= 0);--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_classify_held" CHECK (("mentions"."classify_held_at" is null) = ("mentions"."classify_held_reason" is null) and ("mentions"."classify_held_reason" is null or "mentions"."classify_held_reason" in ('quarantined', 'uncertain')));--> statement-breakpoint
ALTER TABLE "mentions" ADD CONSTRAINT "mentions_alerts_held" CHECK (("mentions"."alerts_held_at" is null) = ("mentions"."alerts_held_reason" is null) and ("mentions"."alerts_held_reason" is null or "mentions"."alerts_held_reason" in ('quarantined', 'uncertain')));