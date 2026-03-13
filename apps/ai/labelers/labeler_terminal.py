import numpy as np
import psycopg2
import json
import random
import os
import sys
import tty
import termios
from collections import defaultdict

# ── CONFIGURATION ──────────────────────────────────────────
DB_URL = "postgresql://postgres.sspvmpguwdcvlnvwxllb:REDACTED_DB_PASSWORD@aws-1-eu-central-1.pooler.supabase.com:5432/postgres"
SAVE_FILE = 'zaviot_clean_500.json'
TARGET_PAIRS = 500

def getch():
    fd = sys.stdin.fileno()
    old_settings = termios.tcgetattr(fd)
    try:
        tty.setraw(sys.stdin.fileno())
        ch = sys.stdin.read(1)
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old_settings)
    return ch

def clear_screen():
    os.system('clear')

# ── FETCH & PREP (ZERO LAG ARCHITECTURE) ───────────────────
clear_screen()
print("⏳ Fetching 3,000 recent articles from Supabase...")
try:
    conn = psycopg2.connect(DB_URL)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, title, category, published_at, embedding 
        FROM "Article" 
        WHERE embedding IS NOT NULL 
        ORDER BY published_at DESC 
        LIMIT 3000
    """)
    rows = cursor.fetchall()
    cursor.close()
    conn.close()
except Exception as e:
    print(f"❌ DB Error: {e}")
    sys.exit(1)

print(f"✅ Fetched {len(rows)} articles. Mining for hard pairs...")

articles = []
for r in rows:
    emb = json.loads(r[4]) if isinstance(r[4], str) else r[4]
    articles.append({
        'id': r[0], 'title': r[1], 'category': r[2], 
        'date': r[3], 'emb': np.array(emb)
    })

# Vectorized Similarity Matrix (In-Memory)
embs_matrix = np.array([a['emb'] for a in articles])
norms = np.linalg.norm(embs_matrix, axis=1, keepdims=True)
embs_matrix = embs_matrix / np.where(norms == 0, 1, norms)
sim_matrix = np.dot(embs_matrix, embs_matrix.T)

# ── MINE FOR DIVERSE, HARD PAIRS ──────────────────────────
candidate_pairs = []
article_usage = defaultdict(int)
indices = list(range(len(articles)))
random.shuffle(indices)

for i in indices:
    for j in range(i + 1, len(articles)):
        a, b = articles[i], articles[j]
        
        # Diversity: Max 2 appearances per article
        if article_usage[a['id']] >= 2 or article_usage[b['id']] >= 2: continue
        # Precision: Same category, within 12 hours
        if a['category'] != b['category']: continue
        time_diff = abs((a['date'] - b['date']).total_seconds()) / 3600
        if time_diff > 12: continue
            
        sim = float(sim_matrix[i, j])
        # The "Danger Zone"
        if 0.40 <= sim <= 0.85:
            candidate_pairs.append((a, b, sim, time_diff))
            article_usage[a['id']] += 1
            article_usage[b['id']] += 1
            
        if len(candidate_pairs) >= TARGET_PAIRS + 50: break
    if len(candidate_pairs) >= TARGET_PAIRS + 50: break

random.shuffle(candidate_pairs)
queue = candidate_pairs[:TARGET_PAIRS]

# ── INTERACTIVE UI ─────────────────────────────────────────
labeled_data = []
if os.path.exists(SAVE_FILE):
    with open(SAVE_FILE, 'r', encoding='utf-8') as f:
        labeled_data = json.load(f)

start_idx = len(labeled_data)
if start_idx >= TARGET_PAIRS:
    print(f"🎉 You already finished! Check {SAVE_FILE}.")
    sys.exit(0)

print(f"🚀 Ready! Mining complete. Press any key to start labeling...")
getch()

for idx in range(start_idx, len(queue)):
    a, b, sim, time_diff = queue[idx]
    
    clear_screen()
    print("=" * 75)
    print(f" 🏷️  PAIR {idx + 1} / {TARGET_PAIRS}   |   Saved: {len(labeled_data)}")
    print("=" * 75)
    print(f" 📊 Similarity: {sim:.3f} | 📁 {a['category']} | ⏱️ {time_diff:.1f}h gap")
    print("-" * 75)
    print(f" 🔵 A: {a['title']}")
    print(f" 🟠 B: {b['title']}")
    print("=" * 75)
    print(" [1] MATCH      [0] DIFFERENT     [s] SKIP      [q] QUIT")
    print("=" * 75)
    print("\x1b[32mPress key...\x1b[0m", end='', flush=True)
    
    while True:
        choice = getch().lower()
        if choice in ['1', '0', 's', 'q']: break
            
    if choice == 'q': break
    if choice == 's': continue
    
    labeled_data.append({
        'text_a': a['title'], 'text_b': b['title'],
        'label': int(choice), 'bge_sim': sim, 'category': a['category']
    })
    
    if len(labeled_data) % 5 == 0:
        with open(SAVE_FILE, 'w', encoding='utf-8') as f:
            json.dump(labeled_data, f, ensure_ascii=False, indent=2)

with open(SAVE_FILE, 'w', encoding='utf-8') as f:
    json.dump(labeled_data, f, ensure_ascii=False, indent=2)

clear_screen()
print(f"✅ Success! {len(labeled_data)} clean pairs saved to '{SAVE_FILE}'.")
