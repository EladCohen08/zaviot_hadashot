"""
Mine hard pairs for Gemini labeling.
Uses numpy similarity (same approach as mine_easy_neg.py — proven working).

Heuristics:
  Hard Positive: sim 0.50-0.87, gap < 12h   → likely same event
  Hard Negative: sim 0.50-0.87, gap > 7 days → recurring topic, different event
  Gray zone (12h-7d): SKIPPED

Sim distribution enforced equally across 4 buckets:
  0.50-0.60, 0.60-0.70, 0.70-0.80, 0.80-0.87
So the model sees the full difficulty spectrum, not just easy low-sim pairs.

Place in: apps/ai/labelers/mine_hard_queue.py
Run:      python3 mine_hard_queue.py
Output:   gemini_mining_queue.json
"""

import os, json, random, time
import numpy as np
import psycopg2
from collections import defaultdict
from datetime import timedelta
from dotenv import load_dotenv

script_dir = os.path.dirname(os.path.abspath(__file__))
load_dotenv(dotenv_path=os.path.normpath(os.path.join(script_dir, '../../../.env')))

DB_URL = os.getenv("DIRECT_URL")

CATEGORIES = [
    'Military / Security', 'International', 'Sports', 'Crime / Law',
    'Health', 'Society / Culture', 'Politics', 'Economy', 'Technology',
]

# Sim buckets — equal quota per bucket forces full spectrum coverage
SIM_BUCKETS = [
    (0.50, 0.60),
    (0.60, 0.70),
    (0.70, 0.80),
    (0.80, 0.87),
]

POS_GAP      = 12 * 3600   # < 12 hours  → hard positive
NEG_GAP      = 7  * 86400  # > 7 days    → hard negative
WINDOW_DAYS  = 60
MAX_USAGE    = 10           # max times one article appears across all pairs
# Per bucket per heuristic per category — controls final size and balance
# 4 buckets × 2 heuristics × 9 cats × 200 = 14,400 pairs total
# Upper buckets (0.70+) are rare so we try for 200 but accept whatever exists
QUOTA_PER_BUCKET = 200

def mine():
    total_start = time.time()

    print("⛏️  Hard Pair Mining — enforced sim distribution", flush=True)
    print(f"   Hard pos:  sim 0.50–0.87  |  gap < 12h", flush=True)
    print(f"   Hard neg:  sim 0.50–0.87  |  gap > 7 days", flush=True)
    print(f"   Gray zone: 12h–7 days     |  SKIPPED", flush=True)
    print(f"   Sim buckets: {[f'{lo:.2f}-{hi:.2f}' for lo,hi in SIM_BUCKETS]}", flush=True)
    print(f"   Quota per bucket per heuristic: {QUOTA_PER_BUCKET}", flush=True)
    print(f"   Target total: ~{QUOTA_PER_BUCKET * len(SIM_BUCKETS) * 2 * len(CATEGORIES):,} pairs\n", flush=True)

    conn   = psycopg2.connect(DB_URL)
    cursor = conn.cursor()

    print("  Loading existing TrainingPairs for dedup...", end=" ", flush=True)
    t = time.time()
    cursor.execute('SELECT article_a_id, article_b_id FROM "TrainingPair"')
    existing_pairs = set()
    for r in cursor.fetchall():
        existing_pairs.add((min(r[0], r[1]), max(r[0], r[1])))
    print(f"{len(existing_pairs):,} existing ({time.time()-t:.1f}s)\n", flush=True)

    cursor.execute('SELECT MIN(published_at), MAX(published_at) FROM "Article" WHERE embedding IS NOT NULL')
    min_date, max_date = cursor.fetchone()
    print(f"  Date range: {min_date.date()} → {max_date.date()}\n", flush=True)

    cat_pools = {}

    for cat_idx, category in enumerate(CATEGORIES, 1):
        cat_start     = time.time()
        article_usage = defaultdict(int)
        seen_pairs    = set(existing_pairs)

        # buckets[heuristic][sim_bucket] = list of pairs
        buckets = {
            "pos": {b: [] for b in SIM_BUCKETS},
            "neg": {b: [] for b in SIM_BUCKETS},
        }

        # Track how full each bucket is
        def bucket_done(h):
            return all(len(buckets[h][b]) >= QUOTA_PER_BUCKET for b in SIM_BUCKETS)

        print(f"  [{cat_idx}/{len(CATEGORIES)}] {category}", flush=True)

        window_start = min_date
        window_num   = 0
        while window_start <= max_date:
            # Stop if all buckets are full for both heuristics
            if bucket_done("pos") and bucket_done("neg"):
                print(f"    All buckets full — stopping early", flush=True)
                break

            window_end = window_start + timedelta(days=WINDOW_DAYS)
            window_num += 1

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

                # Shuffle so we don't always grab the same articles
                indices = list(range(len(articles)))
                random.shuffle(indices)

                for i in indices:
                    for j in range(i + 1, len(articles)):
                        sim = float(sim_matrix[i, j])

                        # Find which sim bucket this belongs to
                        sim_bucket = None
                        for b in SIM_BUCKETS:
                            if b[0] <= sim < b[1]:
                                sim_bucket = b
                                break
                        if sim_bucket is None:
                            continue  # outside 0.50-0.87

                        a, b_art = articles[i], articles[j]
                        pair_key = (min(a['id'], b_art['id']), max(a['id'], b_art['id']))

                        if pair_key in seen_pairs:
                            continue
                        if article_usage[a['id']] >= MAX_USAGE or article_usage[b_art['id']] >= MAX_USAGE:
                            continue

                        gap = abs((a['date'] - b_art['date']).total_seconds())

                        if gap < POS_GAP:
                            heuristic = "pos"
                        elif gap > NEG_GAP:
                            heuristic = "neg"
                        else:
                            continue  # gray zone

                        # Only add if this bucket still needs pairs
                        if len(buckets[heuristic][sim_bucket]) >= QUOTA_PER_BUCKET:
                            continue

                        buckets[heuristic][sim_bucket].append({
                            'id_a':      a['id'],
                            'id_b':      b_art['id'],
                            'title_a':   a['title'],
                            'title_b':   b_art['title'],
                            'category':  category,
                            'bge_sim':   round(sim, 4),
                            'heuristic': heuristic,
                        })
                        seen_pairs.add(pair_key)
                        article_usage[a['id']] += 1
                        article_usage[b_art['id']] += 1

            # Progress line per window
            pos_counts = {b: len(buckets["pos"][b]) for b in SIM_BUCKETS}
            neg_counts = {b: len(buckets["neg"][b]) for b in SIM_BUCKETS}
            total_pos  = sum(pos_counts.values())
            total_neg  = sum(neg_counts.values())
            elapsed    = time.time() - cat_start

            pos_str = " ".join(f"{lo:.1f}-{hi:.1f}:{pos_counts[(lo,hi)]}" for lo,hi in SIM_BUCKETS)
            neg_str = " ".join(f"{lo:.1f}-{hi:.1f}:{neg_counts[(lo,hi)]}" for lo,hi in SIM_BUCKETS)
            print(f"    w{window_num} {window_start.date()} | art={len(rows):>4} | "
                  f"pos={total_pos:>4} [{pos_str}] | "
                  f"neg={total_neg:>5} [{neg_str}] | {elapsed:.1f}s", flush=True)

            window_start = window_end

        # Flatten all buckets into one list for this category
        cat_pairs = []
        for h in ["pos", "neg"]:
            for b in SIM_BUCKETS:
                cat_pairs.extend(buckets[h][b])

        random.shuffle(cat_pairs)
        cat_pools[category] = cat_pairs

        # Per-category summary with bucket breakdown
        elapsed = time.time() - cat_start
        total_pos = sum(len(buckets["pos"][b]) for b in SIM_BUCKETS)
        total_neg = sum(len(buckets["neg"][b]) for b in SIM_BUCKETS)
        print(f"\n  ✅ {category}", flush=True)
        print(f"     pos={total_pos:,}  neg={total_neg:,}  total={len(cat_pairs):,}  ({elapsed:.1f}s)", flush=True)
        print(f"     Pos buckets: " + "  ".join(f"{lo:.2f}-{hi:.2f}:{len(buckets['pos'][(lo,hi)]):>3}" for lo,hi in SIM_BUCKETS), flush=True)
        print(f"     Neg buckets: " + "  ".join(f"{lo:.2f}-{hi:.2f}:{len(buckets['neg'][(lo,hi)]):>3}" for lo,hi in SIM_BUCKETS), flush=True)
        print(flush=True)

    cursor.close()
    conn.close()

    # Interleave categories — same as mine_easy_neg.py
    print("  Interleaving categories...", flush=True)
    all_results = []
    iters       = {cat: iter(pairs) for cat, pairs in cat_pools.items() if pairs}
    active_cats = list(iters.keys())
    while active_cats:
        exhausted = []
        for cat in active_cats:
            try:
                all_results.append(next(iters[cat]))
            except StopIteration:
                exhausted.append(cat)
        for cat in exhausted:
            active_cats.remove(cat)

    random.shuffle(all_results)

    # ── FINAL REPORT ─────────────────────────────────────────
    total_pos   = sum(1 for p in all_results if p['heuristic'] == 'pos')
    total_neg   = sum(1 for p in all_results if p['heuristic'] == 'neg')
    total_pairs = len(all_results)
    batches     = total_pairs // 5 + 1
    nights      = max(1, batches // 900 + 1)
    elapsed     = time.time() - total_start

    print(f"\n{'═'*65}", flush=True)
    print(f"  FINAL RESULTS", flush=True)
    print(f"{'═'*65}", flush=True)

    print(f"\n  {'Category':<25} {'pos':>6} {'neg':>6} {'total':>7}", flush=True)
    print(f"  {'─'*50}", flush=True)
    for cat in CATEGORIES:
        pairs = cat_pools.get(cat, [])
        p = sum(1 for x in pairs if x['heuristic'] == 'pos')
        n = sum(1 for x in pairs if x['heuristic'] == 'neg')
        print(f"  {cat:<25} {p:>6,} {n:>6,} {p+n:>7,}", flush=True)
    print(f"  {'─'*50}", flush=True)
    print(f"  {'TOTAL':<25} {total_pos:>6,} {total_neg:>6,} {total_pairs:>7,}", flush=True)

    print(f"\n  Sim distribution:", flush=True)
    for lo, hi in SIM_BUCKETS:
        n   = sum(1 for p in all_results if lo <= p['bge_sim'] < hi)
        pct = 100 * n / max(total_pairs, 1)
        bar = '█' * (n // max(total_pairs // 40, 1))
        print(f"    {lo:.2f}-{hi:.2f}: {n:>6,}  ({pct:>5.1f}%)  {bar}", flush=True)

    sims = [p['bge_sim'] for p in all_results]
    print(f"\n  Sim stats: min={min(sims):.3f}  max={max(sims):.3f}  "
          f"mean={sum(sims)/len(sims):.3f}", flush=True)
    print(f"\n  Mine time:      {elapsed:.1f}s ({elapsed/60:.1f} min)", flush=True)
    print(f"  Gemini batches: {batches:,}  (5 pairs/batch)", flush=True)
    print(f"  Nights needed:  ~{nights}", flush=True)

    out_path = os.path.join(script_dir, "gemini_mining_queue.json")
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(all_results, f, ensure_ascii=False, indent=2)

    print(f"\n  ✅ Saved {total_pairs:,} pairs → {out_path}", flush=True)
    print(f"  Next: nohup python3 gemini_massive_labeler.py > labeler_log.txt 2>&1 &", flush=True)

if __name__ == "__main__":
    mine()
