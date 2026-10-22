CREATE TABLE "destination_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"route_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"connection_revision" integer NOT NULL,
	"application_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"issue_id" uuid,
	"state" text NOT NULL,
	"admitted_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"result" jsonb,
	CONSTRAINT "destination_requests_operation" CHECK ("destination_requests"."operation" in ('attachment-lookup', 'issue-lookup', 'team-test', 'issue-create', 'attachment-create')),
	CONSTRAINT "destination_requests_state" CHECK ("destination_requests"."state" in ('running', 'finished', 'uncertain')),
	CONSTRAINT "destination_requests_generation" CHECK ("destination_requests"."generation" >= 1),
	CONSTRAINT "destination_requests_connection_revision" CHECK ("destination_requests"."connection_revision" >= 1),
	CONSTRAINT "destination_requests_issue" CHECK (("destination_requests"."operation" = 'team-test') = ("destination_requests"."issue_id" is null)),
	CONSTRAINT "destination_requests_deadline" CHECK ("destination_requests"."deadline_at" > "destination_requests"."admitted_at"),
	CONSTRAINT "destination_requests_finished" CHECK (("destination_requests"."state" = 'finished') = ("destination_requests"."finished_at" is not null)),
	CONSTRAINT "destination_requests_result" CHECK ("destination_requests"."state" = 'running' or "destination_requests"."result" is not null)
);
--> statement-breakpoint
ALTER TABLE "destination_connections" ADD COLUMN "admission_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "destination_requests" ADD CONSTRAINT "destination_requests_application_id_oauth_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."oauth_applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_requests" ADD CONSTRAINT "destination_requests_connection" FOREIGN KEY ("connection_id","project_id") REFERENCES "public"."destination_connections"("id","project_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "destination_requests_unresolved" ON "destination_requests" USING btree ("connection_id") WHERE "destination_requests"."state" in ('running', 'uncertain');--> statement-breakpoint
CREATE INDEX "destination_requests_due" ON "destination_requests" USING btree ("deadline_at","id") WHERE "destination_requests"."state" = 'running';--> statement-breakpoint
CREATE INDEX "destination_requests_retention" ON "destination_requests" USING btree ("finished_at","id") WHERE "destination_requests"."state" = 'finished';