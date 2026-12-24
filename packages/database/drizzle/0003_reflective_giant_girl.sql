ALTER TABLE "conversations" ADD COLUMN "status" text DEFAULT 'UNDERSTANDING' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "state" jsonb DEFAULT '{}'::jsonb NOT NULL;