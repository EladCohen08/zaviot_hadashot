-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "labeling";

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateEnum
CREATE TYPE "lean" AS ENUM ('LEFT', 'CENTER_LEFT', 'CENTER', 'CENTER_RIGHT', 'RIGHT');

-- CreateEnum
CREATE TYPE "sector" AS ENUM ('GENERAL', 'BUSINESS', 'SPORTS', 'HAREDI', 'RELIGIOUS_ZIONIST', 'ARAB', 'LOCAL', 'OFFICIAL');

-- CreateEnum
CREATE TYPE "article_kind" AS ENUM ('FLASH', 'ARTICLE');

-- CreateEnum
CREATE TYPE "topic" AS ENUM ('SECURITY', 'POLITICS', 'ECONOMY', 'TECH', 'SPORTS', 'HEALTH', 'SOCIETY', 'WORLD', 'CRIME_LAW', 'GENERAL');

-- CreateEnum
CREATE TYPE "feed_type" AS ENUM ('RSS', 'GOOGLE_NEWS');

-- CreateEnum
CREATE TYPE "blindspot" AS ENUM ('FOR_LEFT', 'FOR_RIGHT');

-- CreateEnum
CREATE TYPE "run_status" AS ENUM ('RUNNING', 'OK', 'PARTIAL', 'FAILED');

-- CreateTable
CREATE TABLE "source" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "domain" TEXT,
    "homepage_url" TEXT,
    "lean" "lean",
    "sector" "sector",
    "owner" TEXT,
    "lean_citation" TEXT,
    "curated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_feed" (
    "id" TEXT NOT NULL,
    "source_id" TEXT,
    "url" TEXT NOT NULL,
    "type" "feed_type" NOT NULL DEFAULT 'RSS',
    "article_kind" "article_kind" NOT NULL DEFAULT 'ARTICLE',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "etag" TEXT,
    "last_modified" TEXT,
    "last_fetched_at" TIMESTAMPTZ(3),
    "last_ok_at" TIMESTAMPTZ(3),
    "last_error" TEXT,
    "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_feed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "article" (
    "id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "title_norm" TEXT NOT NULL,
    "description" TEXT,
    "image_url" TEXT,
    "kind" "article_kind" NOT NULL DEFAULT 'ARTICLE',
    "topic" "topic",
    "published_at" TIMESTAMPTZ(3),
    "ingested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source_id" TEXT NOT NULL,
    "story_id" TEXT,
    "story_similarity" DOUBLE PRECISION,
    "embedding" halfvec(1024),
    "embedding_model" TEXT,

    CONSTRAINT "article_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "story" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "topic" "topic",
    "summary" JSONB,
    "summary_updated_at" TIMESTAMPTZ(3),
    "summary_stale" BOOLEAN NOT NULL DEFAULT true,
    "summary_article_count" INTEGER NOT NULL DEFAULT 0,
    "centroid" halfvec(1024),
    "article_count" INTEGER NOT NULL DEFAULT 0,
    "source_count" INTEGER NOT NULL DEFAULT 0,
    "count_left" INTEGER NOT NULL DEFAULT 0,
    "count_center_left" INTEGER NOT NULL DEFAULT 0,
    "count_center" INTEGER NOT NULL DEFAULT 0,
    "count_center_right" INTEGER NOT NULL DEFAULT 0,
    "count_right" INTEGER NOT NULL DEFAULT 0,
    "count_unrated" INTEGER NOT NULL DEFAULT 0,
    "blindspot" "blindspot",
    "first_published_at" TIMESTAMPTZ(3),
    "first_source_id" TEXT,
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "story_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_run" (
    "id" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "status" "run_status" NOT NULL DEFAULT 'RUNNING',
    "trigger" TEXT,
    "git_sha" TEXT,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "error" TEXT,

    CONSTRAINT "pipeline_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labeling"."article_label" (
    "article_id" TEXT NOT NULL,
    "is_gold" BOOLEAN NOT NULL DEFAULT false,
    "gemini_processed" BOOLEAN NOT NULL DEFAULT false,
    "gemini_processed_at" TIMESTAMPTZ(3),

    CONSTRAINT "article_label_pkey" PRIMARY KEY ("article_id")
);

-- CreateTable
CREATE TABLE "labeling"."training_pair" (
    "id" SERIAL NOT NULL,
    "title_a" TEXT NOT NULL,
    "title_b" TEXT NOT NULL,
    "label" INTEGER NOT NULL,
    "category" TEXT,
    "bge_sim" DOUBLE PRECISION,
    "bucket" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "training_pair_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "labeling"."gold_cluster" (
    "set_name" TEXT NOT NULL,
    "article_id" TEXT NOT NULL,
    "cluster_id" TEXT NOT NULL,
    "labeled_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gold_cluster_pkey" PRIMARY KEY ("set_name","article_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "source_slug_key" ON "source"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "source_name_key" ON "source"("name");

-- CreateIndex
CREATE INDEX "source_domain_idx" ON "source"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "source_feed_url_key" ON "source_feed"("url");

-- CreateIndex
CREATE INDEX "source_feed_source_id_idx" ON "source_feed"("source_id");

-- CreateIndex
CREATE UNIQUE INDEX "article_url_key" ON "article"("url");

-- CreateIndex
CREATE INDEX "article_source_id_title_norm_idx" ON "article"("source_id", "title_norm");

-- CreateIndex
CREATE INDEX "article_source_id_published_at_idx" ON "article"("source_id", "published_at" DESC);

-- CreateIndex
CREATE INDEX "article_story_id_idx" ON "article"("story_id");

-- CreateIndex
CREATE INDEX "article_kind_published_at_idx" ON "article"("kind", "published_at" DESC);

-- CreateIndex
CREATE INDEX "article_ingested_at_idx" ON "article"("ingested_at" DESC);

-- CreateIndex
CREATE INDEX "article_title_trgm_idx" ON "article" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "story_last_activity_at_idx" ON "story"("last_activity_at" DESC);

-- CreateIndex
CREATE INDEX "story_source_count_last_activity_at_idx" ON "story"("source_count", "last_activity_at" DESC);

-- CreateIndex
CREATE INDEX "story_blindspot_last_activity_at_idx" ON "story"("blindspot", "last_activity_at" DESC);

-- CreateIndex
CREATE INDEX "story_title_trgm_idx" ON "story" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "pipeline_run_started_at_idx" ON "pipeline_run"("started_at" DESC);

-- CreateIndex
CREATE INDEX "pipeline_run_status_started_at_idx" ON "pipeline_run"("status", "started_at" DESC);

-- CreateIndex
CREATE INDEX "gold_cluster_set_name_cluster_id_idx" ON "labeling"."gold_cluster"("set_name", "cluster_id");

-- AddForeignKey
ALTER TABLE "source_feed" ADD CONSTRAINT "source_feed_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article" ADD CONSTRAINT "article_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "article" ADD CONSTRAINT "article_story_id_fkey" FOREIGN KEY ("story_id") REFERENCES "story"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "story" ADD CONSTRAINT "story_first_source_id_fkey" FOREIGN KEY ("first_source_id") REFERENCES "source"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "labeling"."article_label" ADD CONSTRAINT "article_label_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "article"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------------
-- Hand-written below: what Prisma 7 can't express. `prisma migrate diff` ignores all of it.
-- ---------------------------------------------------------------------------------------------------

-- Vector search: cosine HNSW on the half-precision embeddings (pgvector >= 0.7).
CREATE INDEX "article_embedding_hnsw_idx" ON "article" USING hnsw ("embedding" halfvec_cosine_ops);
CREATE INDEX "story_centroid_hnsw_idx" ON "story" USING hnsw ("centroid" halfvec_cosine_ops);

-- Work queues for the pipeline (DB-as-queue): rows still to embed, to cluster, stories to summarise.
CREATE INDEX "article_unembedded_idx" ON "article" ("ingested_at") WHERE "embedding" IS NULL;
CREATE INDEX "article_unclustered_idx" ON "article" ("ingested_at")
  WHERE "story_id" IS NULL AND "embedding" IS NOT NULL;
CREATE INDEX "story_summary_stale_idx" ON "story" ("last_activity_at" DESC) WHERE "summary_stale";

-- One title normaliser for every writer (dedup key article.title_norm). Call it from SQL, e.g.
--   INSERT INTO article (..., title, title_norm) VALUES (..., $1, normalize_title($1))
-- Rules: lowercase; Hebrew punctuation marks (maqaf, paseq, sof pasuq) become spaces; niqqud and
-- cantillation are dropped; quote marks are dropped (so צה"ל = צה״ל = צהל); ASCII and common Unicode
-- punctuation/whitespace become one space; trimmed. Letters of any script (Hebrew, Arabic, Latin...)
-- are kept. Explicit code-point ranges, so only lower() depends on the database locale.
CREATE OR REPLACE FUNCTION normalize_title(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT AS $$
  SELECT btrim(regexp_replace(
           regexp_replace(
             regexp_replace(
               regexp_replace(lower(t), '[\u05BE\u05C0\u05C3\u05C6]', ' ', 'g'),
             '[\u0591-\u05C7]', '', 'g'),
           '[\u0022\u0027\u0060\u05F3\u05F4\u2018\u2019\u201C\u201D]', '', 'g'),
         '[\u0009-\u000D\u0020-\u002F\u003A-\u0040\u005B-\u005E\u005F\u007B-\u007E\u00A0-\u00BF\u00D7\u00F7\u060C\u061B\u061F\u066A-\u066D\u2000-\u206F\u3000-\u303F\uFE30-\uFE4F\uFF01-\uFF0F]+', ' ', 'g'))
$$;

-- Recompute a story's counts, coverage-by-lean, first source and blindspot from its articles.
-- Call after any change to story membership or to a source's lean:
--   SELECT refresh_story_stats(ARRAY['story-id-1', 'story-id-2']);
-- Lean counts are DISTINCT SOURCES per lean (not articles). Blindspot: >= 3 rated sources and
-- >= 80% of them on one side (LEFT+CENTER_LEFT vs RIGHT+CENTER_RIGHT; CENTER counts in the total).
-- Returns the number of stories updated.
CREATE OR REPLACE FUNCTION refresh_story_stats(story_ids text[]) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  updated integer;
BEGIN
  WITH per_source AS (
    SELECT a.story_id, a.source_id, s.lean, count(*) AS n,
           min(coalesce(a.published_at, a.ingested_at)) AS first_at
    FROM article a
    JOIN source s ON s.id = a.source_id
    WHERE a.story_id = ANY (story_ids)
    GROUP BY a.story_id, a.source_id, s.lean
  ), agg AS (
    SELECT story_id,
           sum(n)::int AS article_count,
           count(*)::int AS source_count,
           count(*) FILTER (WHERE lean = 'LEFT')::int AS c_left,
           count(*) FILTER (WHERE lean = 'CENTER_LEFT')::int AS c_center_left,
           count(*) FILTER (WHERE lean = 'CENTER')::int AS c_center,
           count(*) FILTER (WHERE lean = 'CENTER_RIGHT')::int AS c_center_right,
           count(*) FILTER (WHERE lean = 'RIGHT')::int AS c_right,
           count(*) FILTER (WHERE lean IS NULL)::int AS c_unrated,
           min(first_at) AS first_at,
           (array_agg(source_id ORDER BY first_at, source_id))[1] AS first_source_id
    FROM per_source
    GROUP BY story_id
  ), ids AS (
    SELECT DISTINCT unnest(story_ids) AS id
  ), full_agg AS (
    SELECT ids.id,
           coalesce(agg.article_count, 0) AS article_count,
           coalesce(agg.source_count, 0) AS source_count,
           coalesce(agg.c_left, 0) AS c_left,
           coalesce(agg.c_center_left, 0) AS c_center_left,
           coalesce(agg.c_center, 0) AS c_center,
           coalesce(agg.c_center_right, 0) AS c_center_right,
           coalesce(agg.c_right, 0) AS c_right,
           coalesce(agg.c_unrated, 0) AS c_unrated,
           agg.first_at,
           agg.first_source_id
    FROM ids
    LEFT JOIN agg ON agg.story_id = ids.id
  )
  UPDATE story st
  SET article_count = f.article_count,
      source_count = f.source_count,
      count_left = f.c_left,
      count_center_left = f.c_center_left,
      count_center = f.c_center,
      count_center_right = f.c_center_right,
      count_right = f.c_right,
      count_unrated = f.c_unrated,
      first_published_at = f.first_at,
      first_source_id = f.first_source_id,
      blindspot = CASE
        WHEN f.source_count - f.c_unrated >= 3
             AND (f.c_right + f.c_center_right) >= 0.8 * (f.source_count - f.c_unrated) THEN 'FOR_LEFT'::blindspot
        WHEN f.source_count - f.c_unrated >= 3
             AND (f.c_left + f.c_center_left) >= 0.8 * (f.source_count - f.c_unrated) THEN 'FOR_RIGHT'::blindspot
        ELSE NULL
      END,
      updated_at = now()
  FROM full_agg f
  WHERE st.id = f.id;
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated;
END
$$;
