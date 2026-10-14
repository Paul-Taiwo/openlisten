ALTER TABLE "projects" ADD COLUMN "x_cap_usd" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "llm_budget_usd" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "budgets" DROP COLUMN "cap_override_usd";