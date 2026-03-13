"""
Mines easy negative pairs from DB.
Definition: sim < 0.50, same category → auto label 0

Safe because gold data shows zero positives below sim 0.60.

Diversity strategy:
- Per-category cap: each category gets MAX_PER_CAT pairs max
- Round-robin across categories so no single category dominates
- Processes in monthly time windows so all time periods are represented
- Enforces sim distribution: spreads pairs across sim buckets
- article_usage cap of 5 prevents one article dominating

Usage:
  python miners/mine_easy_neg.py
  python miners/mine_easy_neg.py --limit 10000 --per-cat 1000
"""

import argparse
import psycopg2
import numpy as np
import json
import random
import time
import os
from collections import defaultdict
from datetime import timedelta

DB_URL = "postgresql://postgres.sspvmpguwdcvlnvwxllb:REDACTED_DB_PASSWORD@aws-1-eu-central-1.pooler.supabase.com:5432/postgres"

SCRIPT_DIR  = os.path.dirname(os.path.abspath(__file__))
OUTPUT_FILE = os.path.join(SCRIPT_DIR, "easy_neg_output.json")

SIM_MAX     = 0.50
WINDOW_DAYS = 30
MAX_USAGE   = 5

SIM_BUCKETS = [
    (0.00, 0.20),
    (0.20, 0.35),
    (0.35, 0.50),
]

CATEGORIES = [
    'Military / Security', 'Politics', 'Economy', 'Technology',
    'Sports', 'Health', 'International', 'Crime / Law',
    'Society / Culture', 'General'
]

parser = argparse.ArgumentParser()
parser.add_argument('--limit',   type=int, default=10000, help='Total pairs to mine')
parser.add_argument('--per-cat', type=int, default=1000,  help='Max pairs per category')
args = parser.parse_args()

MAX_PER_CAT = args.per_cat

total_start = time.time()
print("⏳ Connecting to DB...")
conn    = psycopg2.connect(DB_URL)
cursor  = conn.cursor()

print("📋 Loading existing pairs to avoid duplicates...")
cursor.execute('SELECT article_a_id, article_b_id FROM "TrainingPair"')
existing_pairs = set()
for r in cursor.fetchall():
    existing_pairs.add((min(r[0], r[1]), max(r[0], r[1])))
print(f"   Found {len(existing_pairs)} existing pairs in DB")

cursor.execute('SELECT MIN(published_at), MAX(published_at) FROM "Article" WHERE embedding IS NOT NULL')
min_date, max_date = cursor.fetchone()
print(f"   Article date range: {min_date.date()} → {max_date.date()}")

# ── Mine each category independently ────────────────────────
cat_pools = {}

for category in CATEGORIES:
    print(f"\n📂 Processing: {category}")
    cat_pairs     = []
    article_usage = defaultdict(int)
    seen_pairs    = set(existing_pairs)
    window_count  = 0

    window_start = min_date
    while window_start <= max_date:
        if len(cat_pairs) >= MAX_PER_CAT:
            break

        window_end = window_start + timedelta(days=WINDOW_DAYS)

        cursor.execute("""
            SELECT id, title, published_at, embedding
            FROM "Article"
            WHERE embedding IS NOT NULL
              AND category = %s
              AND published_at >= %s
              AND published_at <  %s
        """, (category, window_start, window_end))
        rows = cursor.fetchall()

        if len(rows) >= 2:
            articles = []
            for r in rows:
                emb = json.loads(r[3]) if isinstance(r[3], str) else r[3]
                articles.append({
                    'id':    r[0],
                    'title': r[1],
                    'date':  r[2],
                    'emb':   np.array(emb, dtype=np.float32)
                })

            embs  = np.array([a['emb'] for a in articles], dtype=np.float32)
            norms = np.linalg.norm(embs, axis=1, keepdims=True)
            embs  = embs / np.where(norms == 0, 1, norms)
            sim_matrix = np.dot(embs, embs.T)

            buckets = defaultdict(list)
            indices = list(range(len(articles)))
            random.shuffle(indices)
            for i in indices:
                for j in range(i + 1, len(articles)):
                    sim = float(sim_matrix[i, j])
                    if sim < SIM_MAX:
                        for (lo, hi) in SIM_BUCKETS:
                            if lo <= sim < hi:
                                buckets[(lo, hi)].append((sim, i, j))
                                break

            for key in buckets:
                random.shuffle(buckets[key])

            bucket_iters = {k: iter(v) for k, v in buckets.items()}
            bucket_keys  = list(SIM_BUCKETS)
            exhausted    = set()

            while len(exhausted) < len(bucket_keys):
                if len(cat_pairs) >= MAX_PER_CAT:
                    break
                for bk in bucket_keys:
                    if len(cat_pairs) >= MAX_PER_CAT:
                        break
                    if bk in exhausted:
                        continue
                    try:
                        sim, i, j = next(bucket_iters[bk])
                    except (StopIteration, KeyError):
                        exhausted.add(bk)
                        continue

                    a, b     = articles[i], articles[j]
                    pair_key = (min(a['id'], b['id']), max(a['id'], b['id']))

                    if pair_key in seen_pairs:
                        continue
                    if article_usage[a['id']] >= MAX_USAGE or article_usage[b['id']] >= MAX_USAGE:
                        continue

                    time_gap_days = abs((a['date'] - b['date']).total_seconds()) / 86400
                    cat_pairs.append({
                        'article_a_id':  a['id'],
                        'article_b_id':  b['id'],
                        'title_a':       a['title'],
                        'title_b':       b['title'],
                        'label':         0,
                        'bge_sim':       round(sim, 4),
                        'time_gap_days': round(time_gap_days, 1),
                        'category':      category,
                        'bucket':        'easy_neg'
                    })
                    seen_pairs.add(pair_key)
                    article_usage[a['id']] += 1
                    article_usage[b['id']] += 1

            window_count += 1

        window_start = window_end

    print(f"   ✅ {len(cat_pairs)} pairs  ({window_count} monthly windows scanned)")
    if cat_pairs:
        for lo, hi in SIM_BUCKETS:
            n = sum(1 for p in cat_pairs if lo <= p['bge_sim'] < hi)
            print(f"      sim {lo:.2f}-{hi:.2f}: {n} pairs")

    cat_pools[category] = cat_pairs

# ── Interleave: 1 from each category at a time ──────────────
# cat1[0], cat2[0], cat3[0]... cat1[1], cat2[1]...
# Even if truncated at --limit, all categories are represented
print(f"\n── Interleaving categories ─────────────────────────────")
all_results = []
iters = {cat: iter(pairs) for cat, pairs in cat_pools.items() if pairs}
active_cats = list(iters.keys())

while active_cats and len(all_results) < args.limit:
    exhausted = []
    for cat in active_cats:
        if len(all_results) >= args.limit:
            break
        try:
            all_results.append(next(iters[cat]))
        except StopIteration:
            exhausted.append(cat)
    for cat in exhausted:
        active_cats.remove(cat)

cursor.close()
conn.close()

with open(OUTPUT_FILE, 'w', encoding='utf-8') as f:
    json.dump(all_results, f, ensure_ascii=False, indent=2)

print(f"\n── RESULTS ─────────────────────────────────────────────")
print(f"Total easy negatives mined: {len(all_results)}")

cat_counts = defaultdict(int)
for p in all_results:
    cat_counts[p['category']] += 1
print(f"\nPer-category breakdown:")
for cat in CATEGORIES:
    count = cat_counts.get(cat, 0)
    bar = '█' * (count // 20)
    print(f"  {cat:<25} {count:>5} pairs  {bar}")

print(f"\nSim distribution across full dataset:")
for lo, hi in SIM_BUCKETS:
    n = sum(1 for p in all_results if lo <= p['bge_sim'] < hi)
    print(f"  sim {lo:.2f}-{hi:.2f}: {n} pairs  ({100*n/max(len(all_results),1):.1f}%)")

sims = [p['bge_sim'] for p in all_results]
print(f"\nSimilarity: min={min(sims):.3f}  max={max(sims):.3f}  mean={np.mean(sims):.3f}")
elapsed = time.time() - total_start
print(f"\nSaved to {OUTPUT_FILE}")
print(f"Total time: {elapsed:.1f}s ({elapsed/60:.1f} min)")
print(f"Run: python validate.py --miner {OUTPUT_FILE} --gold all_pairs.json")
