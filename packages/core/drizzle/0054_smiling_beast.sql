DROP INDEX "projects_one_draft";--> statement-breakpoint
DROP INDEX "projects_one_sample";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "deleted_by" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_deleted_by_users_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_one_draft" ON "projects" USING btree ("workspace_id") WHERE "projects"."draft" and "projects"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_one_sample" ON "projects" USING btree ("workspace_id") WHERE "projects"."sample" and "projects"."deleted_at" is null;