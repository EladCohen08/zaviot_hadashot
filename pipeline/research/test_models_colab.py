# ── TEST: bge-m3 vs Cross-Encoder on 100 clean manually labeled pairs ────────
# Upload both files to Colab before running:
#   1. test_pairs_100.json  — the 100 pairs
#   2. your Cross-Encoder model folder from Google Drive

import json
import numpy as np
from sentence_transformers import SentenceTransformer, CrossEncoder

# ── LOAD TEST PAIRS ───────────────────────────────────────────
with open('test_pairs_100.json', 'r', encoding='utf-8') as f:
    pairs = json.load(f)

texts_a = [p['text_a'] for p in pairs]
texts_b = [p['text_b'] for p in pairs]
labels  = np.array([p['label'] for p in pairs])

print(f"Loaded {len(pairs)} pairs")
print(f"  Positive (same event): {labels.sum()}")
print(f"  Negative (different):  {(labels==0).sum()}")

# ── MODEL 1: bge-m3 ───────────────────────────────────────────
print("\nLoading bge-m3...")
bi_encoder = SentenceTransformer('BAAI/bge-m3')

all_texts = list(set(texts_a + texts_b))
embeddings = bi_encoder.encode(all_texts, normalize_embeddings=True, show_progress_bar=True)
text_to_vec = {t: embeddings[i] for i, t in enumerate(all_texts)}

bge_sims = np.array([
    float(np.dot(text_to_vec[a], text_to_vec[b]))
    for a, b in zip(texts_a, texts_b)
])

# ── MODEL 2: CROSS-ENCODER ────────────────────────────────────
# Load from Google Drive — update path to where you saved it
print("\nLoading Cross-Encoder...")
cross_encoder = CrossEncoder('/content/drive/MyDrive/Zaviot_CrossEncoder_V2')
ce_scores = cross_encoder.predict(list(zip(texts_a, texts_b)))

# ── EVALUATE BOTH ─────────────────────────────────────────────
def evaluate(scores, labels, model_name):
    print(f"\n{'='*60}")
    print(f"MODEL: {model_name}")
    print(f"{'='*60}")
    
    best_f1 = 0
    best_t  = 0
    best_stats = {}
    
    thresholds = np.arange(0.10, 0.96, 0.05)
    print(f"{'Thresh':>6} | {'Acc':>6} | {'Prec':>6} | {'Rec':>6} | {'F1':>6}")
    print("-" * 45)
    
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
            best_f1 = f1
            best_t  = t
            best_stats = {'acc': acc, 'prec': prec, 'rec': rec, 'f1': f1, 'tp': tp, 'fp': fp, 'fn': fn, 'tn': tn}
    
    print(f"\nBest → threshold={best_t:.2f} | F1={best_f1:.3f} | Acc={best_stats['acc']:.3f} | Prec={best_stats['prec']:.3f} | Rec={best_stats['rec']:.3f}")
    return best_t, best_f1, best_stats

bge_t, bge_f1, bge_stats = evaluate(bge_sims, labels, "bge-m3 (embedding similarity)")
ce_t,  ce_f1,  ce_stats  = evaluate(ce_scores, labels, "Cross-Encoder (fine-tuned)")

# ── COMPARE ───────────────────────────────────────────────────
print(f"\n{'='*60}")
print(f"FINAL COMPARISON")
print(f"{'='*60}")
print(f"  bge-m3:        F1={bge_f1:.3f}  threshold={bge_t:.2f}")
print(f"  Cross-Encoder: F1={ce_f1:.3f}  threshold={ce_t:.2f}")
winner = "Cross-Encoder" if ce_f1 > bge_f1 else "bge-m3"
diff = abs(ce_f1 - bge_f1)
print(f"\n  Winner: {winner} by +{diff:.3f} F1")

# ── DISAGREEMENTS ─────────────────────────────────────────────
# Find pairs where the two models disagree
bge_preds = (bge_sims  >= bge_t).astype(int)
ce_preds  = (ce_scores >= ce_t).astype(int)

disagreements = [
    i for i in range(len(pairs))
    if bge_preds[i] != ce_preds[i]
]

print(f"\n{'='*60}")
print(f"DISAGREEMENTS: {len(disagreements)} pairs where models differ")
print(f"{'='*60}\n")

for i in disagreements:
    p = pairs[i]
    bge_pred = "MATCH" if bge_preds[i] == 1 else "DIFF"
    ce_pred  = "MATCH" if ce_preds[i]  == 1 else "DIFF"
    truth    = "MATCH" if labels[i]    == 1 else "DIFF"
    bge_right = "✅" if bge_preds[i] == labels[i] else "❌"
    ce_right  = "✅" if ce_preds[i]  == labels[i] else "❌"
    
    print(f"[{i+1:03d}] TRUTH={truth}")
    print(f"  A: {p['text_a']}")
    print(f"  B: {p['text_b']}")
    print(f"  bge-m3 (sim={bge_sims[i]:.3f}): {bge_pred} {bge_right}")
    print(f"  CrossEnc (score={ce_scores[i]:.3f}): {ce_pred} {ce_right}")
    print(f"  Note: {p.get('note', '')}")
    print()
