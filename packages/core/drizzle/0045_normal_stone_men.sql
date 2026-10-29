CREATE TABLE "account_mail" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"user_id" uuid,
	"requested_by" uuid,
	"requested_at" timestamp with time zone NOT NULL,
	"state" text NOT NULL,
	"claimed_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "account_mail_state" CHECK ("account_mail"."state" in ('pending', 'sending', 'sent', 'failed', 'skipped')),
	CONSTRAINT "account_mail_lifecycle" CHECK (case "account_mail"."state"
        when 'pending' then "account_mail"."claimed_at" is null and "account_mail"."finished_at" is null
        when 'sending' then "account_mail"."claimed_at" is not null and "account_mail"."finished_at" is null
        else "account_mail"."claimed_at" is not null and "account_mail"."finished_at" is not null
      end)
);
--> statement-breakpoint
ALTER TABLE "account_tokens" DROP CONSTRAINT "account_tokens_purpose";--> statement-breakpoint
ALTER TABLE "admin_state" ADD COLUMN "recovery_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "account_mail" ADD CONSTRAINT "account_mail_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_mail" ADD CONSTRAINT "account_mail_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_mail_one_open" ON "account_mail" USING btree (lower("email")) WHERE "account_mail"."state" in ('pending', 'sending');--> statement-breakpoint
CREATE INDEX "account_mail_scan" ON "account_mail" USING btree ("state","requested_at","id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_tokens_one_recovery" ON "account_tokens" USING btree ((true)) WHERE "account_tokens"."purpose" = 'recovery' and "account_tokens"."consumed_at" is null and "account_tokens"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "account_tokens" ADD CONSTRAINT "account_tokens_purpose" CHECK ("account_tokens"."purpose" in ('bootstrap', 'password-reset', 'recovery'));--> statement-breakpoint
ALTER TABLE "admin_state" ADD CONSTRAINT "admin_state_recovery_version" CHECK ("admin_state"."recovery_version" >= 0);