LOCK TABLE "account_tokens" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "account_tokens"
    WHERE "purpose" = 'legacy-claim' AND "consumed_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'Unconsumed legacy setup claims require review';
  END IF;
END
$$;
--> statement-breakpoint
UPDATE "account_tokens"
SET "purpose" = 'bootstrap'
WHERE "purpose" = 'legacy-claim' AND "consumed_at" IS NOT NULL;
