ALTER TABLE "account_tokens" DROP CONSTRAINT "account_tokens_purpose";--> statement-breakpoint
DROP INDEX "account_tokens_one_claim";--> statement-breakpoint
CREATE UNIQUE INDEX "account_tokens_one_claim" ON "account_tokens" USING btree ((true)) WHERE "account_tokens"."purpose" in ('bootstrap') and "account_tokens"."consumed_at" is null and "account_tokens"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "instance_settings" DROP COLUMN "env_imported_at";--> statement-breakpoint
ALTER TABLE "account_tokens" ADD CONSTRAINT "account_tokens_purpose" CHECK ("account_tokens"."purpose" in ('bootstrap', 'password-reset'));