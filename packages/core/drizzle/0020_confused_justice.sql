DROP INDEX "projects_one_draft";--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_one_draft" ON "projects" USING btree ("workspace_id") WHERE "projects"."draft";