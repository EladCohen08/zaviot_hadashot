import psycopg2
import json

DB_URL = "postgresql://postgres.sspvmpguwdcvlnvwxllb:REDACTED_DB_PASSWORD@aws-1-eu-central-1.pooler.supabase.com:5432/postgres"

conn = psycopg2.connect(DB_URL)
cursor = conn.cursor()

# ── ADDED 'bucket' TO THE SELECT ────────────────────────────
cursor.execute("""
    SELECT id, title_a, title_b, label, bge_sim, category, bucket
    FROM "TrainingPair"
    ORDER BY category, label DESC
""")

rows = cursor.fetchall()
cursor.close()
conn.close()

pairs = []
for r in rows:
    pairs.append({
        'id': r[0],
        'title_a': r[1],
        'title_b': r[2],
        'label': r[3],
        'bge_sim': round(float(r[4]), 3) if r[4] else None,
        'category': r[5],
        'bucket': r[6] # ── NOW WE HAVE THE BUCKET INFO ──
    })

with open('all_pairs.json', 'w', encoding='utf-8') as f:
    json.dump(pairs, f, ensure_ascii=False, indent=2)

print(f"✅ Exported {len(pairs)} pairs to all_pairs.json (including bucket info)")
