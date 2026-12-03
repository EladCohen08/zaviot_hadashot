#!/usr/bin/env bash
# Fails if prisma/schema.prisma and prisma/migrations disagree.
# `prisma migrate diff` can't see the hand-written indexes at the end of the baseline migration (HNSW,
# partial), so it always proposes dropping them; those exact DROP INDEX lines are allowed, nothing else.
# Needs SHADOW_DATABASE_URL (an empty scratch database).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${SHADOW_DATABASE_URL:?set SHADOW_DATABASE_URL to an empty scratch database}"
export DIRECT_URL="${DIRECT_URL:-$SHADOW_DATABASE_URL}"

allowed='^DROP INDEX "(article_embedding_hnsw_idx|story_centroid_hnsw_idx|article_unembedded_idx|article_unclustered_idx|story_summary_stale_idx)";$'
diff_sql=$(npx prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script)
leftover=$(printf '%s\n' "$diff_sql" | grep -v -E '^\s*(--.*)?$' | grep -v -E "$allowed" || true)
if [ -n "$leftover" ]; then
  echo "Schema drift: schema.prisma and prisma/migrations disagree. Create a migration (prisma migrate dev)." >&2
  printf '%s\n' "$leftover" >&2
  exit 1
fi
echo "no drift (schema.prisma matches prisma/migrations)"
