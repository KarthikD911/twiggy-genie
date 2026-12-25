ALTER TABLE "user_preferences" ADD COLUMN "preference_memory_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD COLUMN "preference_memory_cleared_at" timestamp with time zone;
