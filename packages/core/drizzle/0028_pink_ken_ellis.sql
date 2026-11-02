CREATE TABLE "oauth_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"generation" integer NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"secrets" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_applications_provider_generation" UNIQUE("provider","generation"),
	CONSTRAINT "oauth_applications_provider" CHECK ("oauth_applications"."provider" in ('slack', 'discord', 'linear')),
	CONSTRAINT "oauth_applications_generation" CHECK ("oauth_applications"."generation" >= 1),
	CONSTRAINT "oauth_applications_revision" CHECK ("oauth_applications"."revision" >= 1)
);
--> statement-breakpoint
CREATE TABLE "oauth_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state_digest" text NOT NULL,
	"application_id" uuid NOT NULL,
	"application_revision" integer NOT NULL,
	"actor_id" uuid,
	"session_id" uuid,
	"project_id" uuid NOT NULL,
	"route_id" uuid NOT NULL,
	"existing_route_id" uuid,
	"route_fingerprint" text,
	"redirect_uri" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"execution_token" uuid,
	"payload" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"staged_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_intents_stateDigest_unique" UNIQUE("state_digest"),
	CONSTRAINT "oauth_intents_state" CHECK ("oauth_intents"."state" in ('pending', 'exchanging', 'staged', 'activated', 'cancelled', 'expired', 'failed', 'uncertain')),
	CONSTRAINT "oauth_intents_application_revision" CHECK ("oauth_intents"."application_revision" >= 1),
	CONSTRAINT "oauth_intents_state_digest" CHECK ("oauth_intents"."state_digest" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "oauth_intents_route_fingerprint" CHECK ("oauth_intents"."route_fingerprint" is null or "oauth_intents"."route_fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "oauth_intents_existing_route" CHECK (("oauth_intents"."existing_route_id" is null) = ("oauth_intents"."route_fingerprint" is null) and ("oauth_intents"."existing_route_id" is null or "oauth_intents"."route_id" = "oauth_intents"."existing_route_id")),
	CONSTRAINT "oauth_intents_execution_token" CHECK (("oauth_intents"."execution_token" is not null) = ("oauth_intents"."state" in ('exchanging', 'uncertain'))),
	CONSTRAINT "oauth_intents_expiry" CHECK ("oauth_intents"."expires_at" > "oauth_intents"."created_at"),
	CONSTRAINT "oauth_intents_staged_expiry" CHECK (("oauth_intents"."staged_expires_at" is null or "oauth_intents"."staged_expires_at" > "oauth_intents"."created_at") and ("oauth_intents"."state" not in ('staged', 'activated') or "oauth_intents"."staged_expires_at" is not null) and ("oauth_intents"."state" not in ('pending', 'exchanging', 'uncertain') or "oauth_intents"."staged_expires_at" is null))
);
--> statement-breakpoint
ALTER TABLE "oauth_intents" ADD CONSTRAINT "oauth_intents_application_id_oauth_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."oauth_applications"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_intents" ADD CONSTRAINT "oauth_intents_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_intents" ADD CONSTRAINT "oauth_intents_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_intents" ADD CONSTRAINT "oauth_intents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_intents" ADD CONSTRAINT "oauth_intents_existing_route_project" FOREIGN KEY ("existing_route_id","project_id") REFERENCES "public"."routes"("id","project_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_applications_current" ON "oauth_applications" USING btree ("provider") WHERE "oauth_applications"."is_current";--> statement-breakpoint
CREATE INDEX "oauth_intents_disposition" ON "oauth_intents" USING btree ("project_id","state","expires_at");--> statement-breakpoint
CREATE INDEX "oauth_intents_pending" ON "oauth_intents" USING btree ("actor_id","project_id","application_id","state");--> statement-breakpoint
CREATE INDEX "oauth_intents_session" ON "oauth_intents" USING btree ("session_id");