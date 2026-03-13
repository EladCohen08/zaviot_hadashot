import tkinter as tk
import numpy as np
import psycopg2
import json
import random
import sys
import textwrap
from bidi.algorithm import get_display
from collections import defaultdict

# ── CONFIGURATION ──────────────────────────────────────────
DB_URL = "postgresql://postgres.sspvmpguwdcvlnvwxllb:REDACTED_DB_PASSWORD@aws-1-eu-central-1.pooler.supabase.com:5432/postgres"
TARGET_PAIRS = 500

def format_hebrew(text, width=65):
    """Wraps text FIRST, then applies RTL flip to prevent cut-offs."""
    lines = textwrap.wrap(text, width=width)
    return "\n".join([get_display(line) for line in lines])

print("⏳ Connecting to Supabase...")
try:
    conn = psycopg2.connect(DB_URL)
    cursor = conn.cursor()
    
    # 1. Find out how many you've already labeled
    cursor.execute('SELECT COUNT(*) FROM "TrainingPair"')
    labeled_count = cursor.fetchone()[0]
    
    # 2. Load existing pair IDs so we don't show you duplicates
    cursor.execute('SELECT article_a_id, article_b_id FROM "TrainingPair"')
    existing_pairs = set()
    for row in cursor.fetchall():
        existing_pairs.add((row[0], row[1]))
        existing_pairs.add((row[1], row[0]))

    # 3. Fetch the articles pool - MODIFIED: ASC for older data, LIMIT 10k
    print(f"📊 You have {labeled_count}/{TARGET_PAIRS} pairs in the DB. Mining from history...")
    cursor.execute("""
        SELECT id, title, category, published_at, embedding 
        FROM "Article" WHERE embedding IS NOT NULL 
        ORDER BY published_at ASC LIMIT 10000
    """)
    rows = cursor.fetchall()
except Exception as e:
    print(f"❌ DB Error: {e}")
    sys.exit(1)

# ── MATRIX & MINING ────────────────────────────────────────
articles = []
for r in rows:
    emb = json.loads(r[4]) if isinstance(r[4], str) else r[4]
    articles.append({'id': r[0], 'title': r[1], 'category': r[2], 'date': r[3], 'emb': np.array(emb)})

embs_matrix = np.array([a['emb'] for a in articles])
norms = np.linalg.norm(embs_matrix, axis=1, keepdims=True)
embs_matrix = embs_matrix / np.where(norms == 0, 1, norms)
sim_matrix = np.dot(embs_matrix, embs_matrix.T)

cat_buckets = defaultdict(list)
article_usage = defaultdict(int)
indices = list(range(len(articles)))
random.shuffle(indices)

for i in indices:
    for j in range(i + 1, len(articles)):
        a, b = articles[i], articles[j]
        
        # Skip if already in DB
        if (a['id'], b['id']) in existing_pairs: continue
        
        # Balance rules
        if article_usage[a['id']] >= 2 or article_usage[b['id']] >= 2: continue
        if a['category'] != b['category']: continue
        
        time_diff = abs((a['date'] - b['date']).total_seconds()) / 3600
        if time_diff > 12: continue
            
        sim = float(sim_matrix[i, j])
        # Keeping your preferred 0.6 - 0.8 range for hard negatives
        if 0.6 <= sim <= 0.8:
            cat_buckets[a['category']].append((a, b, sim, time_diff))
            article_usage[a['id']] += 1
            article_usage[b['id']] += 1

# Round-Robin Bucket Selection
queue = []
while len(queue) < (TARGET_PAIRS - labeled_count) and cat_buckets:
    for cat in list(cat_buckets.keys()):
        if cat_buckets[cat]:
            queue.append(cat_buckets[cat].pop(0))
            if len(queue) >= (TARGET_PAIRS - labeled_count): break
        else:
            del cat_buckets[cat]

if not queue and labeled_count >= TARGET_PAIRS:
    print("🎉 Finished labeling! 500 pairs are in the DB.")
    sys.exit(0)

# ── GUI APPLICATION ────────────────────────────────────────
class ZaviotApp:
    def __init__(self, root, queue, labeled_count):
        self.root = root
        self.queue = queue
        self.index = 0
        self.labeled_count = labeled_count
        
        self.root.title("Zaviot Clean Data Studio")
        self.root.geometry("1100x700")
        self.root.configure(bg="#121212")
        self.root.bind("<Key>", self.handle_keypress)
        
        self.info_var = tk.StringVar()
        tk.Label(root, textvariable=self.info_var, bg="#121212", fg="#888888", font=("Arial", 14)).pack(pady=20)
        
        self.title_a_var = tk.StringVar()
        tk.Label(root, textvariable=self.title_a_var, bg="#1e1e1e", fg="#4da6ff", font=("Arial", 30, "bold"), 
                 justify="right", anchor="e", padx=20, pady=20).pack(fill="x", padx=50, pady=15)
        
        self.title_b_var = tk.StringVar()
        tk.Label(root, textvariable=self.title_b_var, bg="#1e1e1e", fg="#ff9933", font=("Arial", 30, "bold"), 
                 justify="right", anchor="e", padx=20, pady=20).pack(fill="x", padx=50, pady=15)
        
        instructions = "Press [1] for MATCH   |   Press [0] for DIFFERENT   |   Press [s] to SKIP   |   Press [q] to QUIT"
        tk.Label(root, text=instructions, bg="#121212", fg="#555555", font=("Arial", 16)).pack(side="bottom", pady=40)
        
        self.update_ui()

    def update_ui(self):
        if self.index >= len(self.queue):
            self.root.destroy()
            return
            
        a, b, sim, time_diff = self.queue[self.index]
        total_done = self.labeled_count + self.index
        self.info_var.set(f"Pair {total_done + 1} / {TARGET_PAIRS}  |  Category: {a['category']}  |  bge-m3: {sim:.3f}  |  Gap: {time_diff:.1f}h")
        
        self.title_a_var.set(format_hebrew(a['title']))
        self.title_b_var.set(format_hebrew(b['title']))

    def handle_keypress(self, event):
        char = event.char.lower()
        if char in ['0', '1', 's', 'q']:
            if char == 'q':
                self.root.destroy()
                return
            if char in ['0', '1']:
                a, b, sim, _ = self.queue[self.index]
                
                # Instantly save to Supabase DB
                try:
                    cursor.execute("""
                        INSERT INTO "TrainingPair" (article_a_id, article_b_id, title_a, title_b, label, bge_sim, category)
                        VALUES (%s, %s, %s, %s, %s, %s, %s)
                    """, (a['id'], b['id'], a['title'], b['title'], int(char), sim, a['category']))
                    conn.commit()
                except Exception as e:
                    print(f"Failed to save to DB: {e}")
            
            self.index += 1
            self.update_ui()

root = tk.Tk()
app = ZaviotApp(root, queue, labeled_count)
root.attributes('-topmost', True)
root.update()
root.attributes('-topmost', False)
root.mainloop()

cursor.close()
conn.close()
print("✅ Session closed. Progress saved securely to Supabase.")
