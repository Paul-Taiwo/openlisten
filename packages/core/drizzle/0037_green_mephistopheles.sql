CREATE TABLE "destination_removal_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"route_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"application_id" uuid NOT NULL,
	"generation" integer NOT NULL,
	"reason" text NOT NULL,
	"actor_user_id" uuid,
	"removed_at" timestamp with time zone NOT NULL,
	"route_output" text,
	"credentials" text,
	"access_expires_at" timestamp with time zone,
	"previous_credentials" text,
	"previous_credentials_expires_at" timestamp with time zone,
	"dispose_after" timestamp with time zone NOT NULL,
	"disposed_at" timestamp with time zone,
	CONSTRAINT "destination_removal_evidence_connection" UNIQUE("connection_id"),
	CONSTRAINT "destination_removal_evidence_provider" CHECK ("destination_removal_evidence"."provider" in ('slack', 'discord', 'linear')),
	CONSTRAINT "destination_removal_evidence_reason" CHECK ("destination_removal_evidence"."reason" in ('no-key', 'unreadable')),
	CONSTRAINT "destination_removal_evidence_generation" CHECK ("destination_removal_evidence"."generation" >= 1),
	CONSTRAINT "destination_removal_evidence_dispose_after" CHECK ("destination_removal_evidence"."dispose_after" > "destination_removal_evidence"."removed_at"),
	CONSTRAINT "destination_removal_evidence_linear_only" CHECK ("destination_removal_evidence"."provider" = 'linear' or ("destination_removal_evidence"."credentials" is null and "destination_removal_evidence"."previous_credentials" is null)),
	CONSTRAINT "destination_removal_evidence_expiries" CHECK (("destination_removal_evidence"."credentials" is null or "destination_removal_evidence"."access_expires_at" is not null) and ("destination_removal_evidence"."previous_credentials" is null or "destination_removal_evidence"."previous_credentials_expires_at" is not null)),
	CONSTRAINT "destination_removal_evidence_disposed" CHECK (("destination_removal_evidence"."disposed_at" is null and "destination_removal_evidence"."route_output" is not null) or ("destination_removal_evidence"."disposed_at" is not null and "destination_removal_evidence"."route_output" is null and "destination_removal_evidence"."credentials" is null and "destination_removal_evidence"."previous_credentials" is null))
);
--> statement-breakpoint
ALTER TABLE "destination_removal_evidence" ADD CONSTRAINT "destination_removal_evidence_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_removal_evidence" ADD CONSTRAINT "destination_removal_evidence_application_id_oauth_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."oauth_applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_removal_evidence" ADD CONSTRAINT "destination_removal_evidence_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_removal_evidence" ADD CONSTRAINT "destination_removal_evidence_connection_project" FOREIGN KEY ("connection_id","project_id") REFERENCES "public"."destination_connections"("id","project_id") ON DELETE restrict ON UPDATE no action;