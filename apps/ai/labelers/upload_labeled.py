import os, json, psycopg2, sys
from dotenv import load_dotenv

script_dir = os.path.dirname(os.path.abspath(__file__))
load_dotenv(dotenv_path=os.path.normpath(os.path.join(script_dir, '../../../.env')))

def upload_results():
    checkpoint_path = os.path.join(script_dir, "labeled_checkpoint.json")
    
    if not os.path.exists(checkpoint_path):
        print(f"❌ Checkpoint file not found at: {checkpoint_path}")
        return

    with open(checkpoint_path, 'r', encoding='utf-8') as f:
        data = json.load(f)

    db_url = os.getenv("DIRECT_URL") or os.getenv("DATABASE_URL")
    conn = psycopg2.connect(db_url)
    conn.autocommit = True 
    cur = conn.cursor()

    print(f"🚀 Preparing to process {len(data):,} pairs...")
    
    print("🔍 Checking database for existing pairs...")
    cur.execute('SELECT article_a_id, article_b_id FROM "TrainingPair"')
    existing_pairs = set()
    for row in cur.fetchall():
        existing_pairs.add(tuple(sorted((row[0], row[1]))))
    
    print(f"   Found {len(existing_pairs):,} existing pairs in DB.")
    
    # Filter out duplicates BEFORE we start uploading
    new_pairs = []
    for key, item in data.items():
        pair_tuple = tuple(sorted((item['id_a'], item['id_b'])))
        if pair_tuple not in existing_pairs:
            new_pairs.append((pair_tuple, item, key))

    duplicate_count = len(data) - len(new_pairs)
    print(f"⏭️  Skipping {duplicate_count:,} duplicates.")
    print(f"📤 Starting upload of {len(new_pairs):,} fresh pairs...\n")

    success_count = 0
    error_count = 0
    total_to_upload = len(new_pairs)

    for i, (pair_tuple, item, key) in enumerate(new_pairs, 1):
        try:
            cur.execute("""
                INSERT INTO "TrainingPair" 
                (article_a_id, article_b_id, title_a, title_b, label, category, bge_sim, bucket)
                VALUES (%s, %s, %s, %s, %s, %s, %s, 'gemini_hard')
            """, (
                item['id_a'], 
                item['id_b'], 
                item['title_a'],
                item['title_b'],
                item['gemini_label'], 
                item['category'], 
                item['bge_sim']
            ))
            
            success_count += 1
            
            # --- LIVE PROGRESS BAR ---
            if i % 100 == 0 or i == total_to_upload:
                percent = (i / total_to_upload) * 100
                sys.stdout.write(f"\r   ⏳ Uploading... {i:,}/{total_to_upload:,} ({percent:.1f}%)")
                sys.stdout.flush()

        except Exception as e:
            error_count += 1
            print(f"\n  ❌ Error uploading pair {key}: {e}")

    cur.close()
    conn.close()

    print(f"\n\n✅ UPLOAD COMPLETE")
    print(f"   ──────────────────────────────")
    print(f"   Successfully Added   : {success_count:,}")
    print(f"   Skipped (Duplicates) : {duplicate_count:,}")
    print(f"   Errors               : {error_count:,}")
    print(f"   ──────────────────────────────")

if __name__ == "__main__":
    upload_results()
