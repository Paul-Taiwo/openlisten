CREATE TABLE "network_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"workspace_id" uuid,
	"scheme" text NOT NULL,
	"host" text NOT NULL,
	"port" integer NOT NULL,
	"address" text NOT NULL,
	"cidr" text,
	"smtp_tls" text,
	"label" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "network_exceptions_target" UNIQUE NULLS NOT DISTINCT("scope","workspace_id","scheme","host","port","address"),
	CONSTRAINT "network_exceptions_scope" CHECK ("network_exceptions"."scope" in ('workspace', 'instance')),
	CONSTRAINT "network_exceptions_workspace" CHECK (("network_exceptions"."scope" = 'workspace') = ("network_exceptions"."workspace_id" is not null)),
	CONSTRAINT "network_exceptions_scheme" CHECK ("network_exceptions"."scheme" in ('http', 'https', 'smtp')),
	CONSTRAINT "network_exceptions_port" CHECK ("network_exceptions"."port" between 1 and 65535),
	CONSTRAINT "network_exceptions_host" CHECK ("network_exceptions"."host" <> '' and "network_exceptions"."host" = lower("network_exceptions"."host") and "network_exceptions"."host" !~ '[*/@%[:space:]]|[.]$'),
	CONSTRAINT "network_exceptions_smtp_tls" CHECK (("network_exceptions"."smtp_tls" is null or "network_exceptions"."smtp_tls" in ('implicit', 'starttls')) and ("network_exceptions"."smtp_tls" is not null) = ("network_exceptions"."scheme" = 'smtp' and "network_exceptions"."port" not in (25, 465, 587)))
);
--> statement-breakpoint
ALTER TABLE "instance_state" ADD COLUMN "network_policy_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "network_policy_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "network_exceptions" ADD CONSTRAINT "network_exceptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "network_exceptions" ADD CONSTRAINT "network_exceptions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_state" ADD CONSTRAINT "instance_state_network_policy_revision" CHECK ("instance_state"."network_policy_revision" >= 0);--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_network_policy_revision" CHECK ("workspaces"."network_policy_revision" >= 0);