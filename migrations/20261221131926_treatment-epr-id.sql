-- Muntra's id for each treatment, read from oralcare.se/behandlingar with its name
-- and slug (plan 6.2). Null on rows saved before it was read. Expand only.
ALTER TABLE "core"."treatment_name" ADD COLUMN "epr_treatment_id" text;