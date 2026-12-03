-- Ingest coverage and feed health (docs/ingest.md):
--   feed_type SITEMAP (Google News sitemaps), source_feed.disabled_reason, per-feed last item count/date,
--   article.feed_id (which feed delivered an article: per-feed yield).

-- AlterEnum
ALTER TYPE "feed_type" ADD VALUE 'SITEMAP';

-- AlterTable
ALTER TABLE "article" ADD COLUMN     "feed_id" TEXT;

-- AlterTable
ALTER TABLE "source_feed" ADD COLUMN     "disabled_reason" TEXT,
ADD COLUMN     "last_item_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_item_count" INTEGER;

-- CreateIndex
CREATE INDEX "article_feed_id_ingested_at_idx" ON "article"("feed_id", "ingested_at" DESC);

-- AddForeignKey
ALTER TABLE "article" ADD CONSTRAINT "article_feed_id_fkey" FOREIGN KEY ("feed_id") REFERENCES "source_feed"("id") ON DELETE SET NULL ON UPDATE CASCADE;
