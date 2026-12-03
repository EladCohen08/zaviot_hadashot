# ADR 0003: Schema v2 and one migration history

Status: accepted (2026-12-03)

## Context

The v1 schema was evolved with `prisma db push`: its two migrations built a different schema from the
one in `schema.prisma`, so no fresh database (CI, preview, a new developer) could be built from the repo.
Embeddings were JSON, articles had no ingest time, `category = 'Mivzak'` doubled as the article kind,
sources had no domain or lean, and labeling flags lived in production tables. The rebuild (a Python
pipeline with bge-m3 embeddings and online centroid clustering, and a web app with coverage bars and
blindspots) needs a schema both sides share.

## Decision

- **One baseline migration** (`20261203000000_baseline_v2`) builds v2 from an empty database. The two v1
  migrations are deleted. CI runs `migrate deploy` on a fresh pgvector Postgres and
  `scripts/check-drift.sh` (schema vs migrations must match).
- **Names:** Prisma models PascalCase, fields camelCase, all mapped to **snake_case** tables and columns,
  so the Python pipeline writes plain SQL (`article.title_norm`, `story.count_left`).
- **pgvector `halfvec(1024)`** for `article.embedding` and `story.centroid` (bge-m3, L2-normalised), with
  cosine HNSW indexes: 2 KB per row instead of ~20 KB of JSON, and ANN search in the database.
  `article.embedding_model` records the model so a model change re-embeds old rows.
- **What Prisma 7 can't express lives in the migration SQL:** the HNSW and partial (work-queue) indexes,
  and two SQL functions shared by every writer:
  - `normalize_title(text)`: the one title normaliser (dedup key `article.title_norm`).
  - `refresh_story_stats(text[])`: recomputes a story's article/source counts, distinct sources per lean,
    first source, and the blindspot flag. The rule lives in one place.
    `migrate diff` always proposes dropping those indexes; `check-drift.sh` allows exactly those lines.
    A future `prisma migrate dev` will also propose dropping them: delete those lines from the new migration.
- **Coverage as columns** (`count_left` … `count_right`, `count_unrated`, `source_count`) rather than JSON,
  so the home feed can filter and sort (`source_count >= 2`, `blindspot IS NOT NULL`) with plain indexes.
- **Blindspot rule:** at least 3 sources with a lean, and at least 80% of them on one side (left =
  LEFT + CENTER_LEFT, right = RIGHT + CENTER_RIGHT; CENTER counts in the total). `FOR_LEFT` = a story the
  left barely covers.
- **Story summary is JSONB** with a versioned shape (`packages/db/src/summary.ts`: neutral title, 2–4
  bullets each citing article ids, framing per side citing source ids, model id), plus
  `summary_updated_at`, `summary_stale` and `summary_article_count` to drive re-summarising.
- **Article:** `kind` (FLASH | ARTICLE) replaces the `'Mivzak'` category hack; `topic` is one enum
  taxonomy; `published_at` is the outlet's time (null if unknown) and `ingested_at` is ours.
- **Source registry:** `slug`, `domain`, `lean` (5 points), `sector`, `owner`, `lean_citation`, `aliases`,
  `curated`; feeds move to `source_feed` (with health columns). Outlets are seeded from
  `prisma/seed-data.ts`; the lean and owner labels there are a **draft** for Elad to review before launch.
- **`pipeline_run`** records each run (status, counts, error) for `/status` and the health check.
- **Labeling data moves to the `labeling` schema** (`article_label`, `training_pair`, `gold_cluster`).
  The v1 `ArticleEdge` cache is dropped: online centroid clustering doesn't use pairwise edges.
- **Dedup:** `(source_id, title_norm)` is indexed, not unique: the same headline can legitimately recur
  from one outlet (weather, recurring columns). The pipeline dedups inside a time window.

## Data migration (v1 → v2)

`packages/db/scripts/migrate-v1-to-v2.sh`: stash the v1 tables in schema `legacy_v1`, run
`migrate deploy`, copy every row (timestamps read as UTC, category → kind/topic, labeling flags →
`labeling.article_label`), recount stories, and abort on any row-count mismatch. v1 embeddings (e5) are
not copied; the pipeline re-embeds rows where `embedding IS NULL`. Then `npx prisma db seed`, which merges
the v1 source rows that match an outlet's name or aliases into that outlet.

## Consequences

- The current `apps/feed` and `apps/scraper` code reads v1 names (`published_at` on the Prisma model,
  `category`, `Story.angles`) and stops compiling against v2. The web and pipeline lanes replace them.
- Both lanes must call `normalize_title()` and `refresh_story_stats()` rather than re-implementing them.
