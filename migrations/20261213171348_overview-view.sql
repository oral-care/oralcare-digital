-- Clinic overview gets its own view key (plan 3.3 and 10.2, decided
-- 2026-12-13). The check only gets wider, so the previous release still works
-- against it. Clinic overview already showed for everyone with Availability,
-- Booking statistics or NPS, so just they get the key, open invitations too.
-- Nobody loses anything; an admin unticks it for whoever should not have it.
ALTER TABLE "auth"."user_view" DROP CONSTRAINT "user_view_key";--> statement-breakpoint
ALTER TABLE "auth"."user_view" ADD CONSTRAINT "user_view_key" CHECK ("auth"."user_view"."view" in ('overview', 'availability', 'booking-statistics', 'nps', 'nps-comments', 'funnel', 'tracking-framework', 'monitoring'));--> statement-breakpoint
INSERT INTO "auth"."user_view" ("user_id", "view", "external")
SELECT DISTINCT "user_id", 'overview', "external" FROM "auth"."user_view"
WHERE "view" IN ('availability', 'booking-statistics', 'nps')
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "auth"."invitation" SET "views" = array_append("views", 'overview')
WHERE "used_at" IS NULL
  AND "views" && ARRAY['availability', 'booking-statistics', 'nps']::text[]
  AND NOT 'overview' = ANY("views");
