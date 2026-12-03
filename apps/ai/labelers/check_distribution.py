import json, os
from collections import defaultdict

script_dir = os.path.dirname(os.path.abspath(__file__))
checkpoint_path = os.path.join(script_dir, "labeled_checkpoint.json")

if not os.path.exists(checkpoint_path):
    print("❌ No checkpoint file found!")
    exit()

with open(checkpoint_path, 'r', encoding='utf-8') as f:
    data = json.load(f)

print(f"\n📊 TOTAL PAIRS LABELED: {len(data):,}\n")

cat_counts = defaultdict(lambda: {'match': 0, 'no_match': 0, 'total': 0})
sim_buckets = {(0.50, 0.60): 0, (0.60, 0.70): 0, (0.70, 0.80): 0, (0.80, 0.87): 0}
heuristics = {'pos': 0, 'neg': 0}

for key, item in data.items():
    cat = item.get('category', 'Unknown')
    lbl = item.get('gemini_label', -1)
    sim = item.get('bge_sim', 0)
    heur = item.get('heuristic', 'unknown')

    # Category stats
    cat_counts[cat]['total'] += 1
    if lbl == 1: cat_counts[cat]['match'] += 1
    elif lbl == 0: cat_counts[cat]['no_match'] += 1

    # Heuristic stats
    if heur in heuristics: heuristics[heur] += 1

    # Sim Bucket stats
    for b in sim_buckets.keys():
        if b[0] <= sim < b[1]:
            sim_buckets[b] += 1
            break

print("📁 BY CATEGORY (Gemini's Choice):")
print(f"  {'Category':<22} | {'Total':>6} | {'Match (1)':>9} | {'No Match (0)':>12}")
print("  " + "-"*58)
for cat, counts in sorted(cat_counts.items()):
    print(f"  {cat:<22} | {counts['total']:>6} | {counts['match']:>9} | {counts['no_match']:>12}")

print("\n🎯 BY HEURISTIC (What the Miner expected):")
print(f"  Hard Positives (< 12h) : {heuristics['pos']:>4,}")
print(f"  Hard Negatives (> 7d)  : {heuristics['neg']:>4,}")

print("\n📏 BY SIMILARITY BUCKET:")
for b, count in sim_buckets.items():
    print(f"  {b[0]:.2f} - {b[1]:.2f}: {count:>5,} pairs")
print("\n")
