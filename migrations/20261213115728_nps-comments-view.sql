-- Comments under NPS gets its own view key (plan 3.3 and 10.2, decided
-- 2026-12-13). The check only gets wider, so the previous release still works
-- against it, and no row is added: nobody gets Comments by themselves.
ALTER TABLE "auth"."user_view" DROP CONSTRAINT "user_view_key";--> statement-breakpoint
ALTER TABLE "auth"."user_view" ADD CONSTRAINT "user_view_key" CHECK ("auth"."user_view"."view" in ('availability', 'booking-statistics', 'nps', 'nps-comments', 'funnel', 'tracking-framework', 'monitoring'));