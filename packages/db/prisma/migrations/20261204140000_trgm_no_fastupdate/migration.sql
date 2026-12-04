-- Trigram GIN indexes (site search) grew to ~1.5 KB an article and ~2.3 KB a story with the default
-- fastupdate pending list; built compact they are ~0.2 KB and ~0.5 KB (measured on 19k titles).
-- Inserts are a few dozen rows every 15 minutes, so writing straight into the index costs nothing.
ALTER INDEX "article_title_trgm_idx" SET (fastupdate = off);
ALTER INDEX "story_title_trgm_idx" SET (fastupdate = off);
REINDEX INDEX "article_title_trgm_idx";
REINDEX INDEX "story_title_trgm_idx";
