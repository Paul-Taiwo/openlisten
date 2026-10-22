CREATE TABLE "destination_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"application_id" uuid NOT NULL,
	"generation" integer DEFAULT 1 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"details" text NOT NULL,
	"credentials" text,
	"access_expires_at" timestamp with time zone,
	"previous_credentials" text,
	"previous_credentials_expires_at" timestamp with time zone,
	"refresh_state" text DEFAULT 'idle' NOT NULL,
	"refresh_token" uuid,
	"refresh_started_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone,
	CONSTRAINT "destination_connections_id_project" UNIQUE("id","project_id"),
	CONSTRAINT "destination_connections_provider" CHECK ("destination_connections"."provider" in ('slack', 'discord', 'linear')),
	CONSTRAINT "destination_connections_state" CHECK ("destination_connections"."state" in ('active', 'needs-reconnect', 'disconnected')),
	CONSTRAINT "destination_connections_refresh_state" CHECK ("destination_connections"."refresh_state" in ('idle', 'running', 'uncertain')),
	CONSTRAINT "destination_connections_generation" CHECK ("destination_connections"."generation" >= 1),
	CONSTRAINT "destination_connections_revision" CHECK ("destination_connections"."revision" >= 1),
	CONSTRAINT "destination_connections_credentials_pair" CHECK (("destination_connections"."credentials" is null) = ("destination_connections"."access_expires_at" is null) and ("destination_connections"."previous_credentials" is null) = ("destination_connections"."previous_credentials_expires_at" is null)),
	CONSTRAINT "destination_connections_linear_credentials" CHECK ("destination_connections"."provider" <> 'linear' or "destination_connections"."state" = 'disconnected' or "destination_connections"."credentials" is not null),
	CONSTRAINT "destination_connections_webhook_only" CHECK ("destination_connections"."provider" = 'linear' or ("destination_connections"."credentials" is null and "destination_connections"."previous_credentials" is null and "destination_connections"."refresh_state" = 'idle')),
	CONSTRAINT "destination_connections_refresh_claim" CHECK (("destination_connections"."refresh_state" = 'idle' and "destination_connections"."refresh_token" is null and "destination_connections"."refresh_started_at" is null) or ("destination_connections"."refresh_state" <> 'idle' and "destination_connections"."refresh_token" is not null and "destination_connections"."refresh_started_at" is not null and "destination_connections"."provider" = 'linear' and "destination_connections"."state" = 'active')),
	CONSTRAINT "destination_connections_disconnected" CHECK (("destination_connections"."state" = 'disconnected') = ("destination_connections"."disconnected_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "provider_cleanup" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"application_id" uuid NOT NULL,
	"project_id" uuid,
	"source_kind" text NOT NULL,
	"source_id" uuid NOT NULL,
	"source_generation" integer NOT NULL,
	"operation" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"payload" text,
	"execution_token" uuid,
	"started_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "provider_cleanup_source" UNIQUE("source_kind","source_id","source_generation","operation"),
	CONSTRAINT "provider_cleanup_provider" CHECK ("provider_cleanup"."provider" in ('slack', 'discord', 'linear')),
	CONSTRAINT "provider_cleanup_source_kind" CHECK ("provider_cleanup"."source_kind" in ('intent', 'connection')),
	CONSTRAINT "provider_cleanup_operation" CHECK ("provider_cleanup"."operation" in ('slack-manual', 'discord-webhook-delete', 'linear-revoke')),
	CONSTRAINT "provider_cleanup_state" CHECK ("provider_cleanup"."state" in ('pending', 'running', 'succeeded', 'manual', 'uncertain')),
	CONSTRAINT "provider_cleanup_source_generation" CHECK ("provider_cleanup"."source_generation" >= 1),
	CONSTRAINT "provider_cleanup_attempts" CHECK ("provider_cleanup"."attempts" >= 0),
	CONSTRAINT "provider_cleanup_expiry" CHECK ("provider_cleanup"."expires_at" > "provider_cleanup"."created_at"),
	CONSTRAINT "provider_cleanup_operation_provider" CHECK (("provider_cleanup"."operation" = 'slack-manual' and "provider_cleanup"."provider" = 'slack') or ("provider_cleanup"."operation" = 'discord-webhook-delete' and "provider_cleanup"."provider" = 'discord') or ("provider_cleanup"."operation" = 'linear-revoke' and "provider_cleanup"."provider" = 'linear')),
	CONSTRAINT "provider_cleanup_execution" CHECK (("provider_cleanup"."state" in ('running', 'uncertain') and "provider_cleanup"."execution_token" is not null and "provider_cleanup"."started_at" is not null) or ("provider_cleanup"."state" not in ('running', 'uncertain') and "provider_cleanup"."execution_token" is null and "provider_cleanup"."started_at" is null)),
	CONSTRAINT "provider_cleanup_finished" CHECK (("provider_cleanup"."finished_at" is not null) = ("provider_cleanup"."state" in ('succeeded', 'manual'))),
	CONSTRAINT "provider_cleanup_next_attempt" CHECK ("provider_cleanup"."next_attempt_at" is null or "provider_cleanup"."state" = 'pending'),
	CONSTRAINT "provider_cleanup_payload" CHECK (("provider_cleanup"."state" not in ('pending', 'running', 'uncertain') or "provider_cleanup"."payload" is not null) and ("provider_cleanup"."state" <> 'succeeded' or "provider_cleanup"."payload" is null)),
	CONSTRAINT "provider_cleanup_reason" CHECK (("provider_cleanup"."state" in ('pending', 'running', 'succeeded') and "provider_cleanup"."reason" is null) or ("provider_cleanup"."state" = 'manual' and "provider_cleanup"."reason" is not null and "provider_cleanup"."reason" in ('manual-required', 'shared-authorization', 'scope-unavailable', 'expired', 'attempts-exhausted', 'provider-refused')) or ("provider_cleanup"."state" = 'uncertain' and "provider_cleanup"."reason" is not null and "provider_cleanup"."reason" in ('ambiguous-result')))
);
--> statement-breakpoint
ALTER TABLE "routes" ADD COLUMN "connection_id" uuid;--> statement-breakpoint
ALTER TABLE "destination_connections" ADD CONSTRAINT "destination_connections_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "destination_connections" ADD CONSTRAINT "destination_connections_application" FOREIGN KEY ("application_id","provider") REFERENCES "public"."oauth_applications"("id","provider") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_cleanup" ADD CONSTRAINT "provider_cleanup_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_cleanup" ADD CONSTRAINT "provider_cleanup_application" FOREIGN KEY ("application_id","provider") REFERENCES "public"."oauth_applications"("id","provider") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "destination_connections_project" ON "destination_connections" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "destination_connections_application" ON "destination_connections" USING btree ("application_id","state");--> statement-breakpoint
CREATE INDEX "destination_connections_uncertain" ON "destination_connections" USING btree ("updated_at","id") WHERE "destination_connections"."refresh_state" = 'uncertain';--> statement-breakpoint
CREATE INDEX "provider_cleanup_runnable" ON "provider_cleanup" USING btree ("state","next_attempt_at","id");--> statement-breakpoint
CREATE INDEX "provider_cleanup_project" ON "provider_cleanup" USING btree ("project_id","state");--> statement-breakpoint
CREATE INDEX "provider_cleanup_application" ON "provider_cleanup" USING btree ("application_id","state");--> statement-breakpoint
CREATE INDEX "provider_cleanup_deadline" ON "provider_cleanup" USING btree ("expires_at","id");--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_connection_project" FOREIGN KEY ("connection_id","project_id") REFERENCES "public"."destination_connections"("id","project_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_connection" UNIQUE("connection_id");