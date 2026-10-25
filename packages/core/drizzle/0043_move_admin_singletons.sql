LOCK TABLE "admin_settings", "admin_state", "network_exceptions" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "admin_settings" WHERE "secrets" IS NOT NULL) THEN
    RAISE EXCEPTION 'Saved admin email password must be cleared before this migration';
  END IF;
  IF EXISTS (SELECT 1 FROM "admin_settings" WHERE "id" = 'instance')
    AND EXISTS (SELECT 1 FROM "admin_settings" WHERE "id" = 'admin') THEN
    RAISE EXCEPTION 'Conflicting admin settings rows require review';
  END IF;
  IF EXISTS (SELECT 1 FROM "admin_state" WHERE "id" = 'instance')
    AND EXISTS (SELECT 1 FROM "admin_state" WHERE "id" = 'admin') THEN
    RAISE EXCEPTION 'Conflicting admin state rows require review';
  END IF;
END
$$;
--> statement-breakpoint
UPDATE "admin_settings" SET "id" = 'admin' WHERE "id" = 'instance';
--> statement-breakpoint
UPDATE "admin_state" SET "id" = 'admin' WHERE "id" = 'instance';
--> statement-breakpoint
UPDATE "network_exceptions" SET "scope" = 'admin' WHERE "scope" = 'instance';
