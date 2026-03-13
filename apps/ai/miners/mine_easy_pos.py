"""
Mines easy positive pairs from DB.
Definition: 0.87 <= sim <= 0.98 AND published within 48h → auto label 1

These are safe to auto-label because:
- Gold data shows max negative similarity is 0.681
- So sim >= 0.87 with close time gap is extremely likely to be same event
- Ceiling 0.98 excludes exact duplicates that teach the model lazy shortcuts

Diversity strategy:
- Scans ALL articles per category in weekly time windows
- Old clusters are not missed (unlike ORDER BY published_at DESC)
- No artificial per_category cap — mines until natural exhaustion
- article_usage cap is generous (5) to capture all variants of same story

Usage:
  python miners/mine_easy_pos.py
  python miners/mine_easy_pos.py --limit 10000
"""

import argparse
import psycopg2
import numpy as np
import json
import time
import os
from collections import defaultdict
from datetime import timedelta

DB_URL = "postgresql://postgres.sspvmpguwdcvlnvwxllb:REDACTED_DB_PASSWORD@aws-1-eu-central-1.pooler.supabase.com:5432/postgres"

SCRIPT_DIR  = os.path.dirname(os.path.abspath(__file__))
OUTPUT_FILE = os.path.join(SCRIPT_DIR, "easy_pos_output.json")

SIM_MIN       = 0.87   # floor: safely above max negative (0.681) with margin
SIM_MAX       = 0.98   # ceiling: exclude exact duplicates
MAX_GAP_HOURS = 48     # within 48h → same event very likely
WINDOW_DAYS   = 7      # weekly windows → diversity across all time periods
MAX_USAGE     = 5      # max appearances per article — generous to capture all story variants

CATEGORIES = [
    'Military / Security', 'Politics', 'Economy', 'Technology',
    'Sports', 'Health', 'International', 'Crime / Law',
    'Society / Culture', 'General'
]

parser = argparse.ArgumentParser()
parser.add_argument('--limit', type=int, default=10000, help='Total pairs to mine (default: 10k)')
args = parser.parse_args()

total_start = time.time()
print("⏳ Connecting to DB...")
conn = psycopg2.connect(DB_URL)
cursor = conn.cursor()

# Load existing TrainingPair IDs to avoid duplicates
print("📋 Loading existing pairs to avoid duplicates...")
cursor.execute('SELECT article_a_id, article_b_id FROM "TrainingPair"')
existing_pairs = set()
for r in cursor.fetchall():
    existing_pairs.add((r[0], r[1]))
    existing_pairs.add((r[1], r[0]))
print(f"   Found {len(existing_pairs)//2} existing pairs in DB")

# Get full date range
cursor.execute('SELECT MIN(published_at), MAX(published_at) FROM "Article" WHERE embedding IS NOT NULL')
min_date, max_date = cursor.fetchone()
print(f"   Article date range: {min_date.date()} → {max_date.date()}")

all_results = []
seen_pairs  = set(existing_pairs)  # also track pairs found in this run

for category in CATEGORIES:
    if len(all_results) >= args.limit:
        break

    print(f"\n📂 Processing: {category}")
    cat_pairs     = []
    article_usage = defaultdict(int)
    window_count  = 0

    # Walk every week from oldest to newest
    window_start = min_date
    while window_start <= max_date:
        window_end = window_start + timedelta(days=WINDOW_DAYS)

        cursor.execute("""
            SELECT id, title, published_at, embedding
            FROM "Article"
            WHERE embedding IS NOT NULL
              AND category = %s
              AND published_at >= %s
              AND published_at <  %s
            ORDER BY published_at ASC
        """, (category, window_start, window_end))
        rows = cursor.fetchall()

        if len(rows) >= 2:
            articles = []
            for r in rows:
                emb = json.loads(r[3]) if isinstance(r[3], str) else r[3]
                articles.append({
                    'id':   r[0],
                    'title': r[1],
                    'date':  r[2],
                    'emb':   np.array(emb, dtype=np.float32)
                })

            embs  = np.array([a['emb'] for a in articles], dtype=np.float32)
            norms = np.linalg.norm(embs, axis=1, keepdims=True)
            embs  = embs / np.where(norms == 0, 1, norms)
            sim_matrix = np.dot(embs, embs.T)

            # Collect all qualifying pairs, best similarity first
            window_pairs = []
            for i in range(len(articles)):
                for j in range(i + 1, len(articles)):
                    sim = float(sim_matrix[i, j])
                    if SIM_MIN <= sim <= SIM_MAX:
                        gap_h = abs((articles[i]['date'] - articles[j]['date']).total_seconds()) / 3600
                        if gap_h <= MAX_GAP_HOURS:
                            window_pairs.append((sim, gap_h, i, j))

            window_pairs.sort(reverse=True)

            for sim, gap_h, i, j in window_pairs:
                a, b    = articles[i], articles[j]
                pair_key = (min(a['id'], b['id']), max(a['id'], b['id']))

                if pair_key in seen_pairs:
                    continue
                if article_usage[a['id']] >= MAX_USAGE or article_usage[b['id']] >= MAX_USAGE:
                    continue

                cat_pairs.append({
                    'article_a_id':   a['id'],
                    'article_b_id':   b['id'],
                    'title_a':        a['title'],
                    'title_b':        b['title'],
                    'label':          1,
                    'bge_sim':        round(sim, 4),
                    'time_gap_hours': round(gap_h, 1),
                    'category':       category,
                    'bucket':         'easy_pos'
                })
                seen_pairs.add(pair_key)
                article_usage[a['id']] += 1
                article_usage[b['id']] += 1

            window_count += 1

        window_start = window_end

    print(f"   ✅ {len(cat_pairs)} pairs  ({window_count} weekly windows scanned)")
    all_results.extend(cat_pairs)

all_results = all_results[:args.limit]

cursor.close()
conn.close()

with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
    json.dump(all_results, f, ensure_ascii=False, indent=2)

print(f"\n── RESULTS ────────────────────────────────────────────")
print(f"Total easy positives mined: {len(all_results)}")
cat_counts = defaultdict(int)
for p in all_results:
    cat_counts[p['category']] += 1
for cat, count in sorted(cat_counts.items(), key=lambda x: -x[1]):
    print(f"  {cat:<25} {count:>4} pairs")
sims = [p['bge_sim'] for p in all_results]
gaps = [p['time_gap_hours'] for p in all_results]
print(f"\nSimilarity:  min={min(sims):.3f}  max={max(sims):.3f}  mean={np.mean(sims):.3f}")
print(f"Time gap:    min={min(gaps):.1f}h  max={max(gaps):.1f}h  mean={np.mean(gaps):.1f}h")
elapsed = time.time() - total_start
print(f"\nSaved to {OUTPUT_FILE}")
print(f"Total time: {elapsed:.1f}s ({elapsed/60:.1f} min)")
print(f"Run: python validate.py --miner {OUTPUT_FILE} --gold all_pairs.json")
