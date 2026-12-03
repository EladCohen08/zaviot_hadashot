# 0002. Story grouping: bge-m3 + online centroid clustering (72 h, cos >= 0.64)

Date: 2026-12-03 · Status: superseded by [0008](0008-window-regrouping.md)

## Context
The old grouping (fine-tuned XLM-R cross-encoder with a 0.84–0.90 bar, Leiden CPM, a 0.25 centroid fallback)
scored pairwise F1 0.28 / 0.27 on two hand-labelled windows. Its fine-tuned weights were not in the repo, so it
could not be rebuilt either.

## Decision
Embed each headline with off-the-shelf `BAAI/bge-m3` (MIT, 568M, CPU). In time order, each article joins the
most similar story active in the last 72 hours if cosine to the story centroid (running mean) is >= 0.64;
otherwise it starts a new story. No cross-encoder, no graph, no fallback matching.

Picked over agglomerative, Leiden, HDBSCAN and connected components, and over e5-large, Qwen3 and Hebrew
encoders, on measured pairwise F1 and threshold stability (docs/clustering.md).

## Consequences
- Pairwise F1 0.642 / 0.623 (2.3× the old logic), pair AUC 0.950 vs 0.869; guarded in CI.
- Incremental and resumable: each run only touches new articles and the stories active in the window.
- Stories never merge or split after the fact; an early wrong join stays. A periodic re-cluster pass is possible
  later if the data shows it is needed.
- The threshold plateau is narrow (0.62–0.64); re-tune on a fresh labelled window when the model or the
  embedded text changes.
