INSERT INTO "workspaces" ("id", "name") VALUES ('00000000-0000-4000-8000-000000000001', 'Default workspace');--> statement-breakpoint
UPDATE "projects" SET "workspace_id" = '00000000-0000-4000-8000-000000000001' WHERE "workspace_id" IS NULL;--> statement-breakpoint
INSERT INTO "workspace_settings" ("workspace_id", "value", "revision", "updated_at", "legacy_context") SELECT '00000000-0000-4000-8000-000000000001', "value", "revision", "updated_at", 'instance-settings' FROM "settings" WHERE "id" = 'instance';
