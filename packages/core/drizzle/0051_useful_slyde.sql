ALTER TABLE "account_tokens" DROP CONSTRAINT "account_tokens_purpose";--> statement-breakpoint
ALTER TABLE "account_tokens" DROP CONSTRAINT "account_tokens_target";--> statement-breakpoint
DROP INDEX "account_mail_one_open";--> statement-breakpoint
ALTER TABLE "account_mail" ADD COLUMN "kind" text DEFAULT 'reset' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
CREATE UNIQUE INDEX "account_mail_one_open" ON "account_mail" USING btree (lower("email"),"kind") WHERE "account_mail"."state" in ('pending', 'sending');--> statement-breakpoint
ALTER TABLE "account_mail" ADD CONSTRAINT "account_mail_kind" CHECK ("account_mail"."kind" in ('reset', 'verify'));--> statement-breakpoint
ALTER TABLE "account_tokens" ADD CONSTRAINT "account_tokens_purpose" CHECK ("account_tokens"."purpose" in ('bootstrap', 'password-reset', 'email-verification', 'recovery'));--> statement-breakpoint
ALTER TABLE "account_tokens" ADD CONSTRAINT "account_tokens_target" CHECK (("account_tokens"."purpose" in ('password-reset', 'email-verification')) = ("account_tokens"."user_id" is not null));