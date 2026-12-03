-- Article page enrichment (docs/ingest.md): lead text, paywall flag, page-read queue, syndicated copies.

-- AlterTable
ALTER TABLE "article" ADD COLUMN     "lead" TEXT,
ADD COLUMN     "page_fetched_at" TIMESTAMPTZ(3),
ADD COLUMN     "paywalled" BOOLEAN,
ADD COLUMN     "syndicated_of_id" TEXT;

-- AddForeignKey
ALTER TABLE "article" ADD CONSTRAINT "article_syndicated_of_id_fkey" FOREIGN KEY ("syndicated_of_id") REFERENCES "article"("id") ON DELETE SET NULL ON UPDATE CASCADE;
