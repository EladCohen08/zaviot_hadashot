# Eval fixture

| File | What | Source |
|---|---|---|
| `gold.json` → `windows` | Two windows of real headlines from the Zaviot DB, every multi-article story grouped by hand. **W1**: 2026-02-23 12:00 → 02-25 00:00, 575 articles, 47 stories covering 196 articles. **W2**: 2026-03-03 06:00 → 18:00 (war day 4), 449 articles, 40 stories covering 134 articles. | Research lane, 2026-12-03. Labeled by an agent from loose pre-blocks (bge-m3 + e5 average-linkage at cos 0.62), so merges both embedders missed could be missing. Definition: one event plus same-day follow-ups, reactions and explainers; topic pieces and op-eds stay singletons. |
| `gold.json` → `pairs` | 251 headline pairs labeled same story / different story (162 / 89). | Elad's hand labels (`pipeline/research/zaviot_labeled_pairs.json`). |
| `vectors.npz` | bge-m3 dense vectors (float16, the precision of the production `halfvec` column) for every headline above, keyed by sha1 of the embedded text. | `uv run zaviot-eval --refresh-vectors` (the production embedder). |
| `baseline.json` | The numbers CI holds the line on (`zaviot-eval --check`, tolerance 2 pts). | `uv run zaviot-eval --write-baseline`, after an intended change. |

Float16 gives identical clusters to float32 on both windows; int8 does not (W1 pairwise F1 0.64 → 0.47), see `docs/clustering.md`.
