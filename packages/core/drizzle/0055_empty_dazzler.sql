ALTER TABLE "account_mail" ADD COLUMN "invitation_id" uuid;--> statement-breakpoint
ALTER TABLE "account_tokens" ADD COLUMN "invitation_id" uuid;--> statement-breakpoint
ALTER TABLE "account_mail" ADD CONSTRAINT "account_mail_invitation_id_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_tokens" ADD CONSTRAINT "account_tokens_invitation_id_invitations_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "public"."invitations"("id") ON DELETE cascade ON UPDATE no action;