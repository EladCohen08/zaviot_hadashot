"""
Upload labeled_checkpoint.json to TrainingPair table with bucket='gemini_hard'.
Run in the morning after gemini_massive_labeler.py completes.

Place in: apps/ai/labelers/upload_labeled.py
Run:      python3 labelers/upload_labeled.py [--dry-run]
"""

import os, json, argparse, psycopg2
from collections import defaultdict
from dotenv import load_dotenv

script_dir = os.path.dirname(os.path.abspath(__file__))
load_dotenv(dotenv_path=os.path.normpath(os.path.join(script_dir, '../../../.env')))

parser = argparse.ArgumentParser()
parser.add_argument('--dry-run', action='store_true', help='Show what would be uploaded without writing')
args = parser.parse_args()

def upload():
    checkpoint_path = os.path.join(script_dir, "labeled_checkpoint.json")

    if not os.path.exists(checkpoint_path):
        print("❌ labeled_checkpoint.json not found")
        print("   Run gemini_massive_labeler.py first")
        return

    with open(checkpoint_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    print(f"\n📦 UPLOAD LABELED PAIRS → gemini_hard")
    print(f"   Total in checkpoint: {len(data)}")

    # Stats before upload
    by_cat = defaultdict(lambda: {"pos": 0, "neg": 0})
    for item in data.values():
        cat = item.get("category", "?")
        lbl = item.get("label", -1)
        if lbl == 1:
            by_cat[cat]["pos"] += 1
        else:
            by_cat[cat]["neg"] += 1

    print(f"\n  {'Category':<25} {'pos':>5} {'neg':>5}")
    print(f"  {'─'*40}")
    total_pos = total_neg = 0
    for cat, counts in sorted(by_cat.items()):
        print(f"  {cat:<25} {counts['pos']:>5} {counts['neg']:>5}")
        total_pos += counts["pos"]
        total_neg += counts["neg"]
    print(f"  {'─'*40}")
    print(f"  {'TOTAL':<25} {total_pos:>5} {total_neg:>5}")

    if args.dry_run:
        print(f"\n🔍 DRY RUN — no changes written")
        return

    conn = psycopg2.connect(os.getenv("DATABASE_URL"))
    cur  = conn.cursor()

    inserted   = 0
    skipped    = 0
    errors     = 0

    print(f"\n⬆️  Uploading...")

    for key, item in data.items():
        try:
            cur.execute("""
                INSERT INTO "TrainingPair"
                    (article_a_id, article_b_id, title_a, title_b, label, category, bge_sim, bucket)
                VALUES (%s, %s, %s, %s, %s, %s, %s, 'gemini_hard')
                ON CONFLICT (article_a_id, article_b_id) DO NOTHING;
            """, (
                item['id_a'],
                item['id_b'],
                item['title_a'],
                item['title_b'],
                item['label'],
                item.get('category', ''),
                item.get('bge_sim', 0),
            ))
            if cur.rowcount == 1:
                inserted += 1
            else:
                skipped += 1
        except Exception as e:
            conn.rollback()
            errors += 1
            print(f"  ⚠️  Error on {key}: {str(e)[:60]}")
            continue

    conn.commit()
    cur.close()
    conn.close()

    print(f"\n{'='*45}")
    print(f"  ✅ Inserted:  {inserted}")
    print(f"  ⏭️  Skipped:   {skipped} (already existed)")
    print(f"  ❌ Errors:    {errors}")
    print(f"{'='*45}")

    if inserted > 0:
        print(f"\n  Next: run export_pairs.py to update all_pairs.json")
        print(f"  Then: train V4 on easy + gemini_hard pairs")

if __name__ == "__main__":
    upload()
