import psycopg2
import json

DB_URL = "postgresql://postgres.sspvmpguwdcvlnvwxllb:REDACTED_DB_PASSWORD@aws-1-eu-central-1.pooler.supabase.com:5432/postgres"

def export_to_json():
    print("⏳ Connecting to Supabase...")
    conn = psycopg2.connect(DB_URL)
    cursor = conn.cursor()
    
    # Grab everything that has been labeled
    cursor.execute('''
        SELECT id, title_a, title_b, label, category, bge_sim 
        FROM "TrainingPair" 
        WHERE label IS NOT NULL 
        ORDER BY id ASC
    ''')
    
    rows = cursor.fetchall()
    
    export_data = []
    for r in rows:
        export_data.append({
            "id": r[0],
            "title_a": r[1],
            "title_b": r[2],
            "label": int(r[3]),
            "category": r[4],
            "sim": float(r[5]) if r[5] else None
        })
        
    # Save to JSON with Hebrew support
    filename = 'zaviot_labeled_pairs.json'
    with open(filename, 'w', encoding='utf-8') as f:
        json.dump(export_data, f, ensure_ascii=False, indent=2)
        
    conn.close()
    print(f"✅ Successfully exported {len(export_data)} pairs to '{filename}'!")

if __name__ == "__main__":
    export_to_json()
