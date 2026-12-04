-- Storage on the Neon free tier (0.5 GB): docs/ops.md.
-- Nothing queries vectors by similarity (grouping loads the window's vectors and compares them in Python),
-- so the two HNSW indexes cost ~2.7 KB an article and buy nothing. story.centroid was written every run
-- and never read.
DROP INDEX IF EXISTS "article_embedding_hnsw_idx";
DROP INDEX IF EXISTS "story_centroid_hnsw_idx";
ALTER TABLE "story" DROP COLUMN IF EXISTS "centroid";
