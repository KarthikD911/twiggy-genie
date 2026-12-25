ALTER TABLE "carts" ADD COLUMN "request_budget_paise" integer;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "request_exclude_allergens" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "request_diet" text;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "active_conversation_id" text;
