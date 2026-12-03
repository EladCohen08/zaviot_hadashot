import json
import numpy as np

with open('all_pairs.json', 'r', encoding='utf-8') as f:
    pairs = json.load(f)

sims = [p['bge_sim'] for p in pairs if p['bge_sim'] is not None]
pos_sims = [p['bge_sim'] for p in pairs if p['label'] == 1 and p['bge_sim']]
neg_sims = [p['bge_sim'] for p in pairs if p['label'] == 0 and p['bge_sim']]

print("ALL pairs sim distribution:")
for t in [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]:
    print(f"  sim < {t}: {sum(1 for s in sims if s < t):>3} pairs")

print(f"\nPOSITIVE pairs (label=1):")
print(f"  min={min(pos_sims):.3f} max={max(pos_sims):.3f} mean={np.mean(pos_sims):.3f}")
for t in [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]:
    print(f"  sim < {t}: {sum(1 for s in pos_sims if s < t):>3} pairs")

print(f"\nNEGATIVE pairs (label=0):")
print(f"  min={min(neg_sims):.3f} max={max(neg_sims):.3f} mean={np.mean(neg_sims):.3f}")
for t in [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]:
    print(f"  sim < {t}: {sum(1 for s in neg_sims if s < t):>3} pairs")
