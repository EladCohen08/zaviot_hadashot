# 0008. Story grouping: a learned pair model + average linkage, re-grouping the 72 h window every run

Date: 2026-12-03 · Status: accepted · Supersedes [0002](0002-online-centroid-clustering.md)

## Context
On the new gold set (6 windows, 3,664 articles, two independent labelers + adjudication; `evaluation/data/README.md`)
the online centroid clustering of ADR 0002 scored mean pairwise F1 0.471 on the dev windows and 0.469 on the
held-out test windows. Its errors are mostly splits (pairwise precision 0.72, recall 0.36 on test): a
headline that words the event differently never reaches the 0.64 cosine bar against the story centroid, and an
early wrong decision is never revisited.
Its result also depended on arrival order (G2 F1 0.59-0.69 for the same articles in different tie orders).

## Decision
Every run re-groups all articles of the last 72 hours (`grouping.py`, `stages/cluster.py`):
1. Candidate pairs: each article's 20 nearest neighbours by bge-m3 title cosine and by character 3-5-gram
   TF-IDF cosine of title + the first 300 characters of the lead (union, within 72 h).
2. A logistic regression on 7 pair features (title cosine, TF-IDF cosine, shared and conflicting numbers, log
   time gap, same outlet, both have a lead) gives a same-story probability. Trained on the 3 dev windows only
   (`python -m zaviot_pipeline.evaluation.train_grouping`); the merge threshold tau (0.12) is picked on dev.
3. Average linkage on the sparse probability graph (missing pairs = 0) while the mean pair probability between
   two groups is >= tau. Exact (equal to scipy's UPGMA), O(E log E).
4. Each group keeps the story id most of its articles already had; others become new stories. Only articles
   whose story changed are written; both the story they left and the one they joined get fresh counts, and a
   summary is redone when a story grew or shrank by 3.

Picked over a dozen measured alternatives (tuned cosine, a learned online join, online pair-probability joins, a
merge/split pass, a linear adapter, batch LightGBM, Louvain, pivot, single/complete linkage, LLM event keys, an
LLM judge on near misses); the full table is in docs/clustering.md. LLM event keys gained 0.04 on dev but
nothing on the held-out windows, for ~$5-7 a month; the LLM judge over-merged (G1 -0.11, G2 -0.02 on dev).
Both left out.

## Consequences
- Pairwise F1 on the held-out test windows 0.469 -> 0.637 (G3 busy weekday 0.875, G5 war day 0.512, G6 0.523);
  B-cubed 0.893 -> 0.910. Leave-one-window-out on dev 0.625. Guarded in CI (`zaviot-eval --check`).
- Order-independent: running the stage 6 times over G2 as articles arrive gives exactly the one-shot result.
- Articles can move between stories; the site shows the current grouping. Articles older than the window
  keep their story. `story_similarity` stays the title cosine to the rest of the story, so the site's fade
  (< 0.68, "less related") keeps its meaning; it now marks more articles (40% of grouped dev articles, 15-30%
  before), and 61% of those are misplaced per the gold set (base rate 36%): the fade is still informative.
  A story that loses its newest article gets its last-activity time recomputed.
- Per run: one read of the window (~6,000 articles at ~2,000 a day; vectors in binary, ~12 MB, about what the
  old stage read as text for the story centroids) and ~15 s CPU with ~350 MB working memory for 7,300 articles.
  No new dependency, no LLM, no new storage.
- War days remain hard (0.51): the biggest stories are many angles on one development, and their articles are
  not each other's nearest neighbours. The labelers themselves agreed only 0.38-0.88 on those days.
- Retrain with `train_grouping` when the features, the embedded text or the gold set change; never on test.
