"""
Upload miner output JSON files to TrainingPair table.
Skips duplicates based on (article_a_id, article_b_id) canonical pair.

Usage:
  python upload_miner_output.py --file miners/easy_neg_output.json
  python upload_miner_output.py --file miners/easy_pos_output.json
  python upload_miner_output.py --file miners/easy_neg_output.json --dry-run
"""

import argparse
import json
import os
import sys
from dotenv import load_dotenv
import psycopg2
from psycopg2.extras import execute_values

# Load .env from repo root
load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '../../.env'))

DB_URL = os.getenv("DIRECT_URL") or os.getenv("DATABASE_URL")
if DB_URL:
    DB_URL = DB_URL.replace("?pgbouncer=true", "")
if not DB_URL:
    print("❌ No DB URL found. Set DATABASE_URL in .env")
    sys.exit(1)

parser = argparse.ArgumentParser()
parser.add_argument('--file', required=True, help='Miner JSON file to upload')
parser.add_argument('--dry-run', action='store_true', help='Preview only, no DB writes')
args = parser.parse_args()

with open(args.file, 'r', encoding='utf-8') as f:
    pairs = json.load(f)

print(f"📂 Loaded {len(pairs)} pairs from {args.file}")

conn = psycopg2.connect(DB_URL)
cur = conn.cursor()

# Load existing pairs to deduplicate
print("📋 Loading existing pairs from DB...")
cur.execute('SELECT "article_a_id", "article_b_id" FROM "TrainingPair"')
existing = set()
for a, b in cur.fetchall():
    key = (min(a, b), max(a, b))
    existing.add(key)
print(f"   Found {len(existing)} existing pairs")

# Filter duplicates
to_insert = []
skipped = 0
for p in pairs:
    a, b = p['article_a_id'], p['article_b_id']
    key = (min(a, b), max(a, b))
    if key in existing:
        skipped += 1
        continue
    to_insert.append(p)
    existing.add(key)  # prevent dupes within this batch too

print(f"   Skipping {skipped} duplicates")
print(f"   Inserting {len(to_insert)} new pairs")

if args.dry_run:
    print("🔍 DRY RUN — no changes written")
    conn.close()
    sys.exit(0)

if not to_insert:
    print("✅ Nothing to insert.")
    conn.close()
    sys.exit(0)

# Insert in batches of 500
BATCH = 500
inserted = 0
for i in range(0, len(to_insert), BATCH):
    batch = to_insert[i:i+BATCH]
    rows = [(
        p['article_a_id'],
        p['article_b_id'],
        p['title_a'],
        p['title_b'],
        int(p['label']),
        float(p['bge_sim']),
        p.get('category', ''),
        p.get('bucket', '')
    ) for p in batch]

    execute_values(cur, """
        INSERT INTO "TrainingPair"
            (article_a_id, article_b_id, title_a, title_b, label, bge_sim, category, bucket)
        VALUES %s
    """, rows)
    conn.commit()
    inserted += len(batch)
    print(f"   ✅ Inserted {inserted}/{len(to_insert)}...")

print(f"\n🎉 Done! {inserted} pairs uploaded.")
cur.close()
conn.close()
