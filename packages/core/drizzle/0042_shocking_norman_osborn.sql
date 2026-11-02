ALTER TABLE "instance_settings" RENAME TO "admin_settings";--> statement-breakpoint
ALTER TABLE "instance_state" RENAME TO "admin_state";--> statement-breakpoint
ALTER TABLE "users" RENAME COLUMN "operator" TO "super_admin";--> statement-breakpoint
ALTER TABLE "admin_state" DROP CONSTRAINT "instance_state_setup_secret_pair";--> statement-breakpoint
ALTER TABLE "admin_state" DROP CONSTRAINT "instance_state_setup_secret_version";--> statement-breakpoint
ALTER TABLE "admin_state" DROP CONSTRAINT "instance_state_setup_secret_digest";--> statement-breakpoint
ALTER TABLE "admin_state" DROP CONSTRAINT "instance_state_network_policy_revision";--> statement-breakpoint
ALTER TABLE "network_exceptions" DROP CONSTRAINT "network_exceptions_scope";--> statement-breakpoint
ALTER TABLE "admin_state" ADD CONSTRAINT "admin_state_setup_secret_pair" CHECK (("admin_state"."setup_secret_version" is null) = ("admin_state"."setup_secret_digest" is null));--> statement-breakpoint
ALTER TABLE "admin_state" ADD CONSTRAINT "admin_state_setup_secret_version" CHECK ("admin_state"."setup_secret_version" is null or "admin_state"."setup_secret_version" >= 1);--> statement-breakpoint
ALTER TABLE "admin_state" ADD CONSTRAINT "admin_state_setup_secret_digest" CHECK ("admin_state"."setup_secret_digest" is null or "admin_state"."setup_secret_digest" ~ '^[0-9a-f]{64}$');--> statement-breakpoint
ALTER TABLE "admin_state" ADD CONSTRAINT "admin_state_network_policy_revision" CHECK ("admin_state"."network_policy_revision" >= 0);--> statement-breakpoint
ALTER TABLE "network_exceptions" ADD CONSTRAINT "network_exceptions_scope" CHECK ("network_exceptions"."scope" in ('workspace', 'admin', 'instance'));