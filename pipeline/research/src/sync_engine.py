import json, psycopg2, os
from psycopg2.extras import execute_values
from datetime import datetime
from dotenv import load_dotenv

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '..', '..', '.env'))

def production_sync():
    conn = psycopg2.connect(os.getenv("DIRECT_URL"))
    cur = conn.cursor()

    # 1. טעינת העדכונים מה-JSON
    with open(os.path.join(os.path.dirname(__file__), '..', 'gold_set_labeled.json'), 'r') as f:
        updates = json.load(f)

    stories_to_create = []
    articles_to_update = []
    now = datetime.now()

    for item in updates:
        a_id = item['id']
        topic = item['final_topic']
        s_id = item['true_story_id']

        stories_to_create.append((s_id, s_id, now, now))
        articles_to_update.append((topic, s_id, a_id))

    # 2. יצירת הסטוריז בבאץ' (רק אלו שחסרים)
    print(f"📦 Batch creating {len(stories_to_create)} story headers...")
    execute_values(cur, '''
        INSERT INTO "Story" (id, title, "createdAt", "updatedAt")
        VALUES %s ON CONFLICT (id) DO NOTHING
    ''', stories_to_create)

    # 3. עדכון הכתבות בבאץ' (יעיל פי 100 מעדכון בודד)
    print(f"🔄 Batch updating {len(articles_to_update)} articles...")
    cur.execute('CREATE TEMP TABLE updates (topic TEXT, story_id TEXT, id TEXT) ON COMMIT DROP')
    execute_values(cur, 'INSERT INTO updates VALUES %s', articles_to_update)
    cur.execute('''
        UPDATE "Article" a SET topic = u.topic, story_id = u.story_id
        FROM updates u WHERE a.id = u.id
    ''')

    conn.commit()
    cur.close(); conn.close()
    print("✨ Sync Complete. Only JSON items were updated.")

if __name__ == "__main__":
    production_sync()
