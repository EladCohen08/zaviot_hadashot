-- Step 3 of 3 (v1 -> v2). Copies every v1 row into the v2 tables built by step 2, then checks the
-- row counts and aborts (rolls back) if any differ. legacy_v1 is kept; drop it by hand once checked:
--   DROP SCHEMA legacy_v1 CASCADE;
-- Notes:
-- - v1 timestamps are `timestamp without time zone` written in UTC: read AT TIME ZONE 'UTC'.
-- - v1 has no ingest time: ingested_at = published_at, else the story's createdAt, else now().
-- - v1 embeddings (JSON, older e5 model) are not copied: v2 uses bge-m3, so the pipeline re-embeds
--   every row with embedding IS NULL. The March 2026 dump has none anyway.
-- - Story.summary/angles were free text and NULL in the dump; summaries start empty and stale.
-- - Source lean/owner/domain come from the seed (prisma/seed.ts), run after this.
BEGIN;

-- Sources: slug from the name (latin only), else from the id; numbered on collision.
INSERT INTO source (id, slug, name, domain, homepage_url, created_at, updated_at)
SELECT id,
       CASE WHEN rn = 1 THEN base_slug ELSE base_slug || '-' || rn END,
       name,
       host,
       CASE WHEN host IS NOT NULL THEN homepage_url END,
       created_at AT TIME ZONE 'UTC',
       updated_at AT TIME ZONE 'UTC'
FROM (
  SELECT s.*,
         nullif(lower(regexp_replace(substring(s.homepage_url FROM '^[a-z]+://([^/:?#]+)'), '^www\.', '')), 'unknown.local') AS host,
         b.base_slug,
         row_number() OVER (PARTITION BY b.base_slug ORDER BY s.created_at, s.id) AS rn
  FROM legacy_v1."Source" s
  CROSS JOIN LATERAL (
    SELECT coalesce(
             nullif(btrim(regexp_replace(lower(s.name), '[^a-z0-9]+', '-', 'g'), '-'), ''),
             'src-' || left(md5(s.id), 8)) AS base_slug
  ) b
) x;

INSERT INTO story (id, title, summary_stale, last_activity_at, created_at, updated_at)
SELECT id, title, true,
       "lastActivityAt" AT TIME ZONE 'UTC',
       "createdAt" AT TIME ZONE 'UTC',
       "updatedAt" AT TIME ZONE 'UTC'
FROM legacy_v1."Story";

INSERT INTO article (id, url, title, title_norm, description, image_url, kind, topic,
                     published_at, ingested_at, source_id, story_id, story_similarity)
SELECT a.id, a.url, a.title, normalize_title(a.title), a.description, a.top_image_url,
       CASE WHEN a.category = 'Mivzak' THEN 'FLASH' ELSE 'ARTICLE' END::article_kind,
       CASE a.category
         WHEN 'Military / Security' THEN 'SECURITY'
         WHEN 'Military_Security' THEN 'SECURITY'
         WHEN 'Politics' THEN 'POLITICS'
         WHEN 'Economy' THEN 'ECONOMY'
         WHEN 'Technology' THEN 'TECH'
         WHEN 'Sports' THEN 'SPORTS'
         WHEN 'Health' THEN 'HEALTH'
         WHEN 'Society / Culture' THEN 'SOCIETY'
         WHEN 'International' THEN 'WORLD'
         WHEN 'Crime / Law' THEN 'CRIME_LAW'
         WHEN 'General' THEN 'GENERAL'
       END::topic,
       a.published_at AT TIME ZONE 'UTC',
       coalesce(a.published_at AT TIME ZONE 'UTC', st."createdAt" AT TIME ZONE 'UTC', now()),
       a.source_id, a.story_id, a.story_similarity_score
FROM legacy_v1."Article" a
LEFT JOIN legacy_v1."Story" st ON st.id = a.story_id;

INSERT INTO labeling.article_label (article_id, is_gold, gemini_processed, gemini_processed_at)
SELECT id, is_gold, gemini_processed, gemini_processed_at AT TIME ZONE 'UTC'
FROM legacy_v1."Article"
WHERE is_gold OR gemini_processed OR gemini_processed_at IS NOT NULL;

-- Tables absent from the March 2026 dump but present in the v1 schema: copy if they exist.
DO $$
BEGIN
  IF to_regclass('legacy_v1."TrainingPair"') IS NOT NULL THEN
    INSERT INTO labeling.training_pair (id, title_a, title_b, label, category, bge_sim, bucket, created_at)
    SELECT id, title_a, title_b, label, category, bge_sim, bucket, coalesce(created_at, now())
    FROM legacy_v1."TrainingPair";
    PERFORM setval(pg_get_serial_sequence('labeling.training_pair', 'id'),
                   greatest((SELECT max(id) FROM labeling.training_pair), 1));
  END IF;
  -- ArticleEdge (cross-encoder edge cache) has no v2 counterpart: v2 clusters online by centroid.
END
$$;

SELECT refresh_story_stats(array_agg(id)) AS stories_refreshed FROM story;

-- Row-count check: any mismatch raises, and the whole copy rolls back.
DO $$
DECLARE
  v1 bigint;
  v2 bigint;
  pair record;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES ('legacy_v1."Source"', 'public.source'),
                          ('legacy_v1."Story"', 'public.story'),
                          ('legacy_v1."Article"', 'public.article')) AS p(old_t, new_t)
  LOOP
    EXECUTE 'SELECT count(*) FROM ' || pair.old_t INTO v1;
    EXECUTE 'SELECT count(*) FROM ' || pair.new_t INTO v2;
    RAISE NOTICE '% % -> % %', pair.old_t, v1, pair.new_t, v2;
    IF v1 <> v2 THEN
      RAISE EXCEPTION 'row count mismatch: % has %, % has %', pair.old_t, v1, pair.new_t, v2;
    END IF;
  END LOOP;
  IF to_regclass('legacy_v1."TrainingPair"') IS NOT NULL THEN
    SELECT count(*) INTO v1 FROM legacy_v1."TrainingPair";
    SELECT count(*) INTO v2 FROM labeling.training_pair;
    IF v1 <> v2 THEN
      RAISE EXCEPTION 'row count mismatch: TrainingPair has %, training_pair has %', v1, v2;
    END IF;
  END IF;
END
$$;

COMMIT;
