# Story grouping: how articles become stories

Zaviot shows one card per news *story* with every outlet's headline under it. Grouping is the product: too loose
and unrelated events share a card, too strict and the same event appears five times.

## The pipeline (`pipeline/src/zaviot_pipeline/clustering.py`)

```
new article ─ embed headline with BAAI/bge-m3 (dense, CPU, L2-normalised, float16 in Postgres)
            ─ compare with every story active in the last 72 h:  cos(article, story centroid)
            ─ best >= 0.64 ?  join it (centroid = running mean, lastActivityAt = max)
                            :  start a new story (single-article stories are stories too;
                                                   the site shows stories with >= 2 outlets)
```

Articles are processed in publish-time order, one at a time, against stories already in the database, so a run
of 15 minutes of news costs one matrix-vector product per article. The same `OnlineClusterer` class runs in
production and in the eval, so CI tests the code that groups real articles, not a copy of it.

## Measured result

Gold: two hand-labelled windows of real headlines (1,024 articles, 87 multi-article stories) and 251 labelled
pairs (fixture: `pipeline/src/zaviot_pipeline/evaluation/data/`). Pairwise F1 counts every pair of articles put
together; it is the strict metric because most articles are singletons, which inflates B-cubed for every method.

| Method | Pairwise F1 W1 / W2 | B-cubed F1 W1 / W2 | Pair AUC |
|---|---|---|---|
| Old production logic (fine-tuned XLM-R cross-encoder, time-scaled 0.84–0.90 bar, Leiden CPM) | 0.28 / 0.27 | 0.88 / 0.90 | 0.869 |
| **bge-m3 + online centroid, 72 h, cos >= 0.64** (this pipeline) | **0.642 / 0.623** | **0.919 / 0.925** | **0.950** |

The old-logic row is from the research replica (the production fine-tuned weights are not in the repo, and the
replica leaves out a story-matching fallback that made production worse still). Other options measured and
rejected: agglomerative average-linkage (0.33 / 0.67), Leiden on a reciprocal top-k graph (0.30 / 0.65),
connected components (0.30 / 0.34, chaining), HDBSCAN (0.40 / 0.44); e5-large (0.60 / 0.67 but its threshold
plateau is 0.005 wide), Hebrew-specific encoders (AlephBERT, DictaBERT, NeoDictaBERT: 0.29–0.51 on W1).

### Why the old logic failed
- The cross-encoder's scores sit near 0 for most pairs (its best threshold is ~0.02), but production required
  >= 0.84, which keeps only 17 % of true same-story pairs. Stories fragmented.
- A fallback then attached any new cluster to the nearest live story at centroid cosine >= 0.25, below the
  embedder's noise floor (every unrelated pair scored >= 0.75). Fragments got glued into blobs.
- A model error filled scores with 0 and the run still reported OK. Here a model error raises and the stage aborts.

## How fragile is 0.64?

`uv run zaviot-eval` prints a sweep. Mean pairwise F1 by threshold:

| t | 0.60 | 0.61 | 0.62 | 0.63 | **0.64** | 0.65 | 0.66 | 0.68 |
|---|---|---|---|---|---|---|---|---|
| pairwise F1 | 0.55 | 0.56 | 0.63 | 0.63 | **0.63** | 0.55 | 0.50 | 0.41 |

- The plateau is 0.62–0.64. Above it, W1's largest story (a 29-article VAT vote) splits and pairwise F1 falls
  fast: one big story holds 406 of W1's 763 gold pairs. Tuning the threshold on W2 alone picks 0.67, which
  scores 0.36 on W1. Treat the pairwise number as "about 0.6", not three significant digits.
- Precision differs a lot by window: 0.96 on a normal day (W1) vs 0.60 on a war day (W2), when many separate
  rocket-alert and strike headlines look alike.
- float16 vectors give identical clusters to float32; int8 quantisation drops W1 to 0.47. Store `halfvec`, not
  int8.

## What CI guards

`.github/workflows/ci-pipeline.yml` runs `uv run zaviot-eval --check` on every PR that touches `pipeline/`: it
clusters both windows with the production settings (`JOIN_THRESHOLD`, `WINDOW_HOURS`) from the committed
vectors and fails if any of W1/W2/mean pairwise F1, B-cubed F1 or pair AUC falls more than 2 points under
`baseline.json`. The vectors are committed (float16, 2.7 MB) so CI needs no model download; `zaviot-eval --live`
re-embeds with the real model, and `--refresh-vectors` rewrites them after a model change.

## Limits and next steps
- Gold windows were labelled by an agent, not by Elad, from pre-blocks built with bge-m3 and e5; that slightly
  favours those embedders. A 20-minute labelling session by a person would make the number firmer.
- Headline-only. Production stores the RSS lede too, but embedding it changes the score distribution and the
  0.64 threshold was tuned on headlines, so it stays off until a gold set with ledes exists.
- 251 pairs and two windows: differences under ~0.03 F1 / ~0.05 pairwise F1 are noise.
- Headroom: every embedder tops out near AUC 0.74 on hard same-topic/different-event pairs, while a
  cross-encoder reaches 0.865. A bge-m3 fine-tune on 3.6k hard pairs, or a reranker only on borderline joins,
  is the next accuracy step.
- The gold windows span 36 h and 12 h, shorter than the 72 h window, so the eval does not exercise window
  expiry; `tests/test_clustering.py` does.
