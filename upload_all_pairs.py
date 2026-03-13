"""
Upload all training pairs to TrainingPair table.
Sources:
  1. apps/ai/all_pairs.json          — 13,171 pairs (gold + easy_pos + easy_neg)
  2. apps/ai/labelers/labeled_checkpoint.json — 3,615 hard pairs (gemini-labeled)
  3. apps/scraper/src/scripts/llm-clustering/training_pairs.json — 1,492 pairs

Run from repo root:
  python3 upload_all_pairs.py
"""

import os, json, sys, psycopg2, psycopg2.extras
from dotenv import load_dotenv

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '.env'))

REPO = os.path.dirname(os.path.abspath(__file__))

FILES = [
    {
        'path': 'apps/ai/all_pairs.json',
        'type': 'list',
        'title_a': 'title_a',
        'title_b': 'title_b',
        'label':   'label',
        'category': 'category',
        'bge_sim':  'bge_sim',
        # bucket mapping: use bucket field directly
        'bucket_field': 'bucket',
        'bucket_map': None,  # use as-is: gold, easy_pos, easy_neg
    },
    {
        'path': 'apps/ai/labelers/labeled_checkpoint.json',
        'type': 'dict_values',
        'title_a': 'title_a',
        'title_b': 'title_b',
        'label':   'gemini_label',
        'category': 'category',
        'bge_sim':  'bge_sim',
        # heuristic field → bucket: pos→hard_pos, neg→hard_neg
        'bucket_field': 'heuristic',
        'bucket_map': {'pos': 'hard_pos', 'neg': 'hard_neg'},
    },
]

def load_pairs(spec):
    path = os.path.join(REPO, spec['path'])
    raw = json.load(open(path, encoding='utf-8'))
    items = list(raw.values()) if spec['type'] == 'dict_values' else raw

    pairs = []
    for x in items:
        label = x.get(spec['label'])
        if label is None:
            continue  # skip unlabeled

        title_a = x.get(spec['title_a'], '').strip()
        title_b = x.get(spec['title_b'], '').strip()
        if not title_a or not title_b:
            continue

        category = x.get(spec['category']) if spec['category'] else None
        bge_sim  = x.get(spec['bge_sim'])  if spec['bge_sim']  else None

        if spec['bucket_field']:
            raw_bucket = x.get(spec['bucket_field'])
            if spec['bucket_map']:
                bucket = spec['bucket_map'].get(raw_bucket, raw_bucket)
            else:
                bucket = raw_bucket
        else:
            bucket = spec.get('bucket_default', 'unknown')

        pairs.append({
            'title_a':  title_a,
            'title_b':  title_b,
            'label':    int(label),
            'category': category,
            'bge_sim':  float(bge_sim) if bge_sim is not None else None,
            'bucket':   bucket,
        })

    return pairs

def main():
    db_url = os.getenv('DIRECT_URL') or os.getenv('DATABASE_URL')
    if not db_url:
        print('❌ No DATABASE_URL or DIRECT_URL in .env')
        sys.exit(1)

    conn = psycopg2.connect(db_url)
    cur = conn.cursor()

    # Create table if not exists
    cur.execute("""
        CREATE TABLE IF NOT EXISTS "TrainingPair" (
            id          SERIAL PRIMARY KEY,
            title_a     TEXT NOT NULL,
            title_b     TEXT NOT NULL,
            label       INTEGER NOT NULL,
            category    TEXT,
            bge_sim     FLOAT,
            bucket      TEXT,
            created_at  TIMESTAMPTZ DEFAULT NOW()
        )
    """)
    print('✅ TrainingPair table ready')

    # Check existing count
    cur.execute('SELECT COUNT(*) FROM "TrainingPair"')
    existing = cur.fetchone()[0]
    print(f'   Existing rows: {existing:,}')

    # Load all pairs
    all_pairs = []
    for spec in FILES:
        pairs = load_pairs(spec)
        print(f'   Loaded {len(pairs):,} pairs from {spec["path"]}')
        all_pairs.append((spec['path'], pairs))

    total = sum(len(p) for _, p in all_pairs)
    print(f'\n📦 Total pairs to upload: {total:,}')

    # Always truncate first
    cur.execute('TRUNCATE TABLE "TrainingPair" RESTART IDENTITY')
    print('   🗑️  Table cleared')

    # Upload in batches
    inserted = 0
    errors = 0

    for source_path, pairs in all_pairs:
        print(f'\n⬆️  Uploading {len(pairs):,} pairs from {os.path.basename(source_path)}...')
        batch = [(p['title_a'], p['title_b'], p['label'], p['category'], p['bge_sim'], p['bucket']) for p in pairs]
        try:
            psycopg2.extras.execute_values(
                cur,
                'INSERT INTO "TrainingPair" (title_a, title_b, label, category, bge_sim, bucket) VALUES %s',
                batch,
                page_size=500
            )
            inserted += len(batch)
            print(f'   ✅ {len(batch):,} rows inserted')
        except Exception as e:
            errors += len(batch)
            print(f'   ❌ Error: {e}')

    conn.commit()
    cur.close()
    conn.close()

    print(f'\n✅ DONE')
    print(f'   Inserted : {inserted:,}')
    print(f'   Errors   : {errors}')

    # Print distribution
    print(f'\n📊 Distribution by bucket:')
    buckets = {}
    for _, pairs in all_pairs:
        for p in pairs:
            b = p['bucket'] or 'unknown'
            buckets[b] = buckets.get(b, 0) + 1
    for b, count in sorted(buckets.items()):
        print(f'   {b:15s}: {count:,}')

if __name__ == '__main__':
    main()
