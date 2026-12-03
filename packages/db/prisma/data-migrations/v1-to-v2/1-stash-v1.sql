-- Step 1 of 3 (v1 -> v2). Moves the v1 tables out of the way into schema legacy_v1 and forgets the
-- old migration history, so step 2 (`prisma migrate deploy`) builds v2 on a clean public schema.
-- Run by scripts/migrate-v1-to-v2.sh. Does nothing unless the v1 tables are still in public (so it never
-- touches a v2 database or its _prisma_migrations), and refuses if legacy_v1 already holds v1 tables.
BEGIN;
CREATE SCHEMA IF NOT EXISTS legacy_v1;
DO $$
DECLARE
  t text;
BEGIN
  IF to_regclass('public."Article"') IS NULL THEN
    RAISE NOTICE 'no v1 tables in public; nothing to stash';
    RETURN;
  END IF;
  IF to_regclass('legacy_v1."Article"') IS NOT NULL THEN
    RAISE EXCEPTION 'both public."Article" and legacy_v1."Article" exist; resolve by hand';
  END IF;
  FOREACH t IN ARRAY ARRAY['Article', 'Story', 'Source', 'ArticleEdge', 'TrainingPair', '_prisma_migrations']
  LOOP
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy_v1', t);
    END IF;
  END LOOP;
  IF to_regtype('public."DiscoveryMethod"') IS NOT NULL THEN
    ALTER TYPE public."DiscoveryMethod" SET SCHEMA legacy_v1;
  END IF;
END
$$;
COMMIT;
