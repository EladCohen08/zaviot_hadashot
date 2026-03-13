"""
Validates auto-labeled miner output against gold labeled pairs.

Usage:
  python validate.py --miner miners/easy_neg_output.json --gold all_pairs.json
  python validate.py --miner miners/easy_pos_output.json --gold all_pairs.json
"""

import argparse
import json

parser = argparse.ArgumentParser()
parser.add_argument('--miner', required=True, help='Miner output JSON to validate')
parser.add_argument('--gold',  required=True, help='Gold labeled pairs JSON')
args = parser.parse_args()

# ── LOAD FILES ─────────────────────────────────────────────
with open(args.miner, 'r', encoding='utf-8') as f:
    miner_pairs = json.load(f)

with open(args.gold, 'r', encoding='utf-8') as f:
    gold_pairs = json.load(f)

# ── BUILD GOLD LOOKUP ──────────────────────────────────────
# Key: (title_a, title_b) normalized → label
def normalize(t):
    return t.strip().replace('\u200f', '').replace('\u200e', '')

gold_lookup = {}
for p in gold_pairs:
    a = normalize(p.get('title_a') or p.get('text_a', ''))
    b = normalize(p.get('title_b') or p.get('text_b', ''))
    label = p.get('label')
    if a and b and label is not None:
        gold_lookup[(a, b)] = int(label)
        gold_lookup[(b, a)] = int(label)  # bidirectional

print(f"Gold pairs loaded:  {len(gold_pairs)}")
print(f"Miner pairs loaded: {len(miner_pairs)}")

# ── CHECK OVERLAP ──────────────────────────────────────────
matched   = 0
correct   = 0
wrong     = 0
not_found = 0
mistakes  = []

for p in miner_pairs:
    a = normalize(p.get('title_a') or p.get('text_a', ''))
    b = normalize(p.get('title_b') or p.get('text_b', ''))
    auto_label = int(p['label'])

    if (a, b) in gold_lookup:
        matched += 1
        gold_label = gold_lookup[(a, b)]
        if auto_label == gold_label:
            correct += 1
        else:
            wrong += 1
            mistakes.append({
                'auto_label': auto_label,
                'gold_label': gold_label,
                'title_a': a,
                'title_b': b,
                'bge_sim': p.get('bge_sim')
            })
    else:
        not_found += 1

# ── RESULTS ────────────────────────────────────────────────
print(f"\n── VALIDATION RESULTS ─────────────────────────────────")
print(f"Miner pairs found in gold:  {matched} / {len(miner_pairs)}")
print(f"Not in gold (can't verify): {not_found}")

if matched > 0:
    accuracy = correct / matched
    print(f"\nCorrect:  {correct} / {matched} ({accuracy:.1%})")
    print(f"Wrong:    {wrong} / {matched} ({wrong/matched:.1%})")
    print(f"\nAuto-label accuracy: {accuracy:.3f}")

    if accuracy >= 0.95:
        print("✅ SAFE to use — accuracy ≥ 95%")
    elif accuracy >= 0.88:
        print("⚠️  BORDERLINE — review mistakes before using")
    else:
        print("❌ UNSAFE — too many wrong labels, fix miner thresholds")

# ── SHOW MISTAKES ──────────────────────────────────────────
if mistakes:
    print(f"\n── MISTAKES ({len(mistakes)}) ──────────────────────────────────")
    for m in mistakes:
        print(f"  Auto={m['auto_label']} | Gold={m['gold_label']} | sim={m['bge_sim']:.3f}")
        print(f"  A: {m['title_a']}")
        print(f"  B: {m['title_b']}")
        print()

if not_found == len(miner_pairs):
    print("\n⚠️  No overlap found between miner and gold set.")
    print("   This is expected if miners use different articles than your gold pairs.")
    print("   Sample 20-30 pairs manually to verify correctness.")
