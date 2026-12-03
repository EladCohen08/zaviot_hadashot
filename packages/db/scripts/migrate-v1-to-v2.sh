#!/usr/bin/env bash
# Migrate a database on the v1 schema (the March 2026 production dump) to schema v2, keeping every
# source, story and article. Usage (from packages/db):
#   DIRECT_URL=postgresql://... scripts/migrate-v1-to-v2.sh
# Then seed the outlet registry: DIRECT_URL=... npx prisma db seed
# The v1 tables stay in schema legacy_v1 until you drop them by hand.
# Re-runnable: each step checks the state first, and step 3 is one transaction (a failure leaves the v2
# tables empty, so the next run copies again).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DIRECT_URL:?set DIRECT_URL to the database to migrate}"
dir=prisma/data-migrations/v1-to-v2
q() { psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -Atc "$1"; }

if [ "$(q "select to_regclass('public.\"Article\"') is not null")" = t ]; then
  echo "1/3 stash v1 tables in schema legacy_v1"
  psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -q -f "$dir/1-stash-v1.sql"
elif [ "$(q "select to_regclass('legacy_v1.\"Article\"') is not null")" = t ]; then
  echo "1/3 v1 tables already in legacy_v1"
else
  echo "no v1 data (neither public.\"Article\" nor legacy_v1.\"Article\"); nothing to migrate" >&2
  exit 1
fi

echo "2/3 prisma migrate deploy"
npx prisma migrate deploy

if [ "$(q 'select exists (select 1 from public.article)')" = t ]; then
  echo "3/3 public.article already has rows; copy skipped"
else
  echo "3/3 copy v1 rows into v2 and check counts"
  psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -q -f "$dir/3-copy-v1.sql"
fi
echo "done. Next: npx prisma db seed"
