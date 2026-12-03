import os
import psycopg2
from collections import defaultdict
from dotenv import load_dotenv

script_dir = os.path.dirname(os.path.abspath(__file__))
load_dotenv(dotenv_path=os.path.normpath(os.path.join(script_dir, '../../../.env')))

def get_sim_bucket(sim):
    if sim is None: return "Unknown"
    if sim < 0.50: return "< 0.50 (Easy Neg)"
    elif sim < 0.60: return "0.50 - 0.59"
    elif sim < 0.70: return "0.60 - 0.69"
    elif sim < 0.80: return "0.70 - 0.79"
    elif sim < 0.90: return "0.80 - 0.89"
    else: return "0.90 - 1.00 (Easy Pos)"

def check_ranges():
    db_url = os.getenv("DIRECT_URL") or os.getenv("DATABASE_URL")
    conn = psycopg2.connect(db_url)
    cur = conn.cursor()

    print("🔍 Analyzing similarity ranges per category...\n")

    cur.execute("""
        SELECT COALESCE(category, 'Unknown'), label, bge_sim 
        FROM "TrainingPair"
    """)
    rows = cur.fetchall()

    # Dictionary to hold stats: stats[category][sim_bucket] = {'pos': 0, 'neg': 0, 'total': 0}
    stats = defaultdict(lambda: defaultdict(lambda: {'pos': 0, 'neg': 0, 'total': 0}))

    for cat, label, sim in rows:
        bucket = get_sim_bucket(sim)
        stats[cat][bucket]['total'] += 1
        if label == 1:
            stats[cat][bucket]['pos'] += 1
        else:
            stats[cat][bucket]['neg'] += 1

    print("📊 DETAILED SIMILARITY DISTRIBUTION BY CATEGORY\n")
    
    # Define the order we want to print the buckets in
    sim_order = [
        "< 0.50 (Easy Neg)", 
        "0.50 - 0.59", 
        "0.60 - 0.69", 
        "0.70 - 0.79", 
        "0.80 - 0.89", 
        "0.90 - 1.00 (Easy Pos)", 
        "Unknown"
    ]

    for cat in sorted(stats.keys()):
        print(f"📁 {cat.upper()}")
        print(f"  {'Sim Range':<22} | {'Total':>6} | {'Pos (1)':>7} | {'Neg (0)':>7}")
        print("  " + "-" * 50)
        
        cat_data = stats[cat]
        for bucket in sim_order:
            if bucket in cat_data:
                b_stats = cat_data[bucket]
                print(f"  {bucket:<22} | {b_stats['total']:>6,} | {b_stats['pos']:>7,} | {b_stats['neg']:>7,}")
        print("")

    cur.close()
    conn.close()

if __name__ == "__main__":
    check_ranges()
