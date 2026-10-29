CREATE TABLE "budget_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"month" text NOT NULL,
	"operation" text NOT NULL,
	"query_key" text NOT NULL,
	"worst_micros" bigint NOT NULL,
	"state" text NOT NULL,
	"basis" text,
	"counted_micros" bigint,
	"actual_micros" bigint,
	"created_at" timestamp with time zone NOT NULL,
	"recover_after" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "budget_reservations_provider" CHECK ("budget_reservations"."provider" in ('x', 'llm')),
	CONSTRAINT "budget_reservations_month" CHECK ("budget_reservations"."month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "budget_reservations_operation" CHECK ("budget_reservations"."operation" in ('x-recent-search', 'x-handle-lookup', 'llm-classify', 'llm-summary', 'llm-brief', 'llm-keyword-discovery', 'llm-keyword-suggestions', 'jev-classify')),
	CONSTRAINT "budget_reservations_state" CHECK ("budget_reservations"."state" in ('open', 'settled', 'released')),
	CONSTRAINT "budget_reservations_worst" CHECK ("budget_reservations"."worst_micros" >= 0 and "budget_reservations"."worst_micros" <= 999999999999),
	CONSTRAINT "budget_reservations_amounts" CHECK (("budget_reservations"."counted_micros" is null or ("budget_reservations"."counted_micros" >= 0 and "budget_reservations"."counted_micros" <= 999999999999)) and ("budget_reservations"."actual_micros" is null or ("budget_reservations"."actual_micros" >= 0 and "budget_reservations"."actual_micros" <= 999999999999))),
	CONSTRAINT "budget_reservations_deadline" CHECK ("budget_reservations"."recover_after" > "budget_reservations"."created_at"),
	CONSTRAINT "budget_reservations_lifecycle" CHECK (case
        when "budget_reservations"."state" = 'open' then "budget_reservations"."basis" is null and "budget_reservations"."counted_micros" is null and "budget_reservations"."actual_micros" is null and "budget_reservations"."closed_at" is null
        when "budget_reservations"."state" = 'released' then "budget_reservations"."closed_at" is not null and "budget_reservations"."basis" is null and "budget_reservations"."counted_micros" is null and "budget_reservations"."actual_micros" is null
        when "budget_reservations"."state" = 'settled' then "budget_reservations"."closed_at" is not null and "budget_reservations"."counted_micros" is not null and "budget_reservations"."basis" is not null and (
          ("budget_reservations"."basis" in ('reported', 'conservative') and "budget_reservations"."actual_micros" is not null and "budget_reservations"."actual_micros" = "budget_reservations"."counted_micros")
          or ("budget_reservations"."basis" = 'recovered' and ("budget_reservations"."actual_micros" is null or ("budget_reservations"."actual_micros" is not null and "budget_reservations"."counted_micros" >= "budget_reservations"."actual_micros")))
        )
        else false
      end)
);
--> statement-breakpoint
ALTER TABLE "budgets" ALTER COLUMN "spent_usd" SET DATA TYPE numeric;--> statement-breakpoint
ALTER TABLE "budget_reservations" ADD CONSTRAINT "budget_reservations_project_id_provider_month_budgets_project_id_provider_month_fk" FOREIGN KEY ("project_id","provider","month") REFERENCES "public"."budgets"("project_id","provider","month") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "budget_reservations_open" ON "budget_reservations" USING btree ("project_id","provider","month") WHERE "budget_reservations"."state" = 'open';--> statement-breakpoint
CREATE INDEX "budget_reservations_recovery" ON "budget_reservations" USING btree ("recover_after") WHERE "budget_reservations"."state" = 'open';