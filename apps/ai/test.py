"""
Universal model tester for Zaviot news deduplication.

Usage:
  python test.py --model bge --testset all_pairs.json
  python test.py --model crossencoder --testset all_pairs.json
  python test.py --model gemini --testset all_pairs.json
  python test.py --model crossencoder --testset all_pairs.json --threshold 0.6
"""

import argparse
import json
import numpy as np
from sklearn.metrics import f1_score, precision_score, recall_score, accuracy_score

# ── CLI ARGS ───────────────────────────────────────────────
parser = argparse.ArgumentParser(description='Test a model on a labeled pair dataset')
parser.add_argument('--model',     required=True, choices=['bge', 'crossencoder', 'gemini'], help='Model to test')
parser.add_argument('--testset',   required=True, help='Path to labeled JSON test set')
parser.add_argument('--threshold', type=float, default=None, help='Override threshold (optional)')
parser.add_argument('--model_path', type=str, default=None, help='Path to local model (for crossencoder)')
parser.add_argument('--show_mistakes', action='store_true', default=True, help='Print mistakes')
args = parser.parse_args()

# ── LOAD TEST SET ──────────────────────────────────────────
with open(args.testset, 'r', encoding='utf-8') as f:
    pairs = json.load(f)

# Support both formats: {text_a, text_b, label} and {title_a, title_b, label}
def get_text(p, key_a, key_b):
    a = p.get('text_a') or p.get('title_a')
    b = p.get('text_b') or p.get('title_b')
    return a, b

texts_a = []
texts_b = []
labels = []
for p in pairs:
    a, b = get_text(p, 'text_a', 'text_b')
    if a and b and p.get('label') is not None:
        texts_a.append(a)
        texts_b.append(b)
        labels.append(int(p['label']))

labels = np.array(labels)
print(f"\nLoaded {len(labels)} pairs from {args.testset}")
print(f"  Positive (label=1): {labels.sum()}")
print(f"  Negative (label=0): {(labels==0).sum()}")

# ── GET SCORES ─────────────────────────────────────────────
scores = None

if args.model == 'bge':
    print("\nLoading bge-m3...")
    from sentence_transformers import SentenceTransformer
    model = SentenceTransformer('BAAI/bge-m3')
    all_texts = list(set(texts_a + texts_b))
    embeddings = model.encode(all_texts, normalize_embeddings=True, show_progress_bar=True)
    text_to_vec = {t: embeddings[i] for i, t in enumerate(all_texts)}
    scores = np.array([
        float(np.dot(text_to_vec[a], text_to_vec[b]))
        for a, b in zip(texts_a, texts_b)
    ])
    print(f"Score range: {scores.min():.3f} - {scores.max():.3f}")

elif args.model == 'crossencoder':
    print("\nLoading Cross-Encoder...")
    from sentence_transformers import CrossEncoder
    model_path = args.model_path or '/content/drive/MyDrive/Zaviot_CrossEncoder_V2'
    model = CrossEncoder(model_path, local_files_only=True)
    scores = model.predict(list(zip(texts_a, texts_b)))
    print(f"Score range: {scores.min():.3f} - {scores.max():.3f}")

elif args.model == 'gemini':
    print("\nTesting Gemini Flash...")
    import google.generativeai as genai
    import os, time

    genai.configure(api_key=os.environ.get('GEMINI_API_KEY'))
    gemini = genai.GenerativeModel('gemini-1.5-flash')

    PROMPT_TEMPLATE = """You are a news deduplication engine.
Apply the witness test: could a single reporter witness BOTH headlines at the exact same moment?

Answer with ONLY a JSON array of 0s and 1s, one per pair. Example: [1, 0, 1]

{pairs}"""

    raw_scores = []
    batch_size = 5
    for i in range(0, len(texts_a), batch_size):
        batch_a = texts_a[i:i+batch_size]
        batch_b = texts_b[i:i+batch_size]
        pair_text = "\n".join([f"Pair {j+1}:\nA: {a}\nB: {b}" for j, (a, b) in enumerate(zip(batch_a, batch_b))])
        prompt = PROMPT_TEMPLATE.format(pairs=pair_text)
        try:
            response = gemini.generate_content(prompt)
            text = response.text.strip()
            # Parse JSON array
            text = text.replace('```json', '').replace('```', '').strip()
            result = json.loads(text)
            raw_scores.extend(result[:len(batch_a)])
        except Exception as e:
            print(f"  Gemini error on batch {i//batch_size}: {e}")
            raw_scores.extend([0] * len(batch_a))
        time.sleep(1)
        if (i // batch_size) % 10 == 0:
            print(f"  {i}/{len(texts_a)} pairs scored...")

    scores = np.array(raw_scores, dtype=float)

# ── THRESHOLD SWEEP ────────────────────────────────────────
print(f"\n{'Thresh':>6} | {'Acc':>6} | {'Prec':>6} | {'Rec':>6} | {'F1':>6}")
print("-" * 45)

best_f1, best_t = 0, 0

if args.model == 'gemini':
    # Gemini outputs 0/1 directly, no threshold sweep needed
    thresholds = [0.5]
else:
    thresholds = np.arange(0.10, 0.96, 0.05)

for t in thresholds:
    preds = (scores >= t).astype(int)
    tp = int(np.sum((preds==1) & (labels==1)))
    fp = int(np.sum((preds==1) & (labels==0)))
    fn = int(np.sum((preds==0) & (labels==1)))
    tn = int(np.sum((preds==0) & (labels==0)))
    acc  = (tp+tn)/len(labels)
    prec = tp/(tp+fp) if (tp+fp)>0 else 0
    rec  = tp/(tp+fn) if (tp+fn)>0 else 0
    f1   = 2*prec*rec/(prec+rec) if (prec+rec)>0 else 0
    marker = " ← BEST" if f1 > best_f1 else ""
    print(f"{t:>6.2f} | {acc:>6.3f} | {prec:>6.3f} | {rec:>6.3f} | {f1:>6.3f}{marker}")
    if f1 > best_f1:
        best_f1, best_t = f1, t

# Use override threshold if provided
if args.threshold:
    best_t = args.threshold

print(f"\nBest threshold: {best_t:.2f} | F1: {best_f1:.3f}")

# ── SHOW MISTAKES ──────────────────────────────────────────
if args.show_mistakes:
    preds_best = (scores >= best_t).astype(int)
    mistakes = [(i, preds_best[i], labels[i], scores[i]) for i in range(len(labels)) if preds_best[i] != labels[i]]
    print(f"\n── MISTAKES AT THRESHOLD {best_t:.2f} ({len(mistakes)} total) ──────────────────────")
    for i, pred, truth, score in mistakes:
        kind = 'FP' if pred == 1 else 'FN'
        note = pairs[i].get('note', '')
        print(f"[{kind}] score={score:.3f} | cat={pairs[i].get('category','?')}")
        print(f"  A: {texts_a[i]}")
        print(f"  B: {texts_b[i]}")
        if note:
            print(f"  Note: {note}")
        print()

# ── SUMMARY ────────────────────────────────────────────────
print("=" * 45)
print(f"Model:     {args.model}")
print(f"Test set:  {args.testset} ({len(labels)} pairs)")
print(f"Threshold: {best_t:.2f}")
preds_best = (scores >= best_t).astype(int)
print(f"Accuracy:  {accuracy_score(labels, preds_best):.3f}")
print(f"Precision: {precision_score(labels, preds_best, zero_division=0):.3f}")
print(f"Recall:    {recall_score(labels, preds_best, zero_division=0):.3f}")
print(f"F1:        {f1_score(labels, preds_best, zero_division=0):.3f}")
print("=" * 45)
