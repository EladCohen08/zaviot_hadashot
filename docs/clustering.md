# Story grouping: how articles become stories

Zaviot shows one card per news *story* with every outlet's headline under it. Grouping is the product: too loose
and unrelated events share a card, too strict and the same event appears five times. This page is the
engineering record: what runs, how it was chosen, the numbers, and what is still weak. The public version is
[methodology.md](methodology.md); the decision is [ADR 0008](decisions/0008-window-regrouping.md).

## What runs (`pipeline/src/zaviot_pipeline/grouping.py`, `stages/cluster.py`)

Every 15-minute run re-groups all articles of the last 72 hours (about 6,000 at ~2,000 a day):

```
articles of the last 72 h (title, first 300 chars of the lead, outlet, time, bge-m3 title vector)
  ─ candidate pairs: each article's 20 nearest neighbours by title-vector cosine
                     ∪ its 20 nearest by char 3-5-gram TF-IDF cosine of title + lead (fit on the window)
                     (both directions, never more than 72 h apart; every other pair counts as 0)
  ─ pair probability: logistic regression on 7 features
        title cosine · TF-IDF cosine · shared numbers · conflicting numbers · log time gap
        · same outlet · both have a lead            (grouping_model.json, trained on dev windows only)
  ─ average linkage on that sparse graph: merge the two groups with the highest mean pair probability
    (missing pairs = 0) while it is >= tau = 0.12; exact UPGMA, O(E log E), equal to scipy's
  ─ story ids: each group keeps the existing story most of its articles are in (one group per story,
    biggest overlap first); other groups become new stories
```

- Only articles whose story changed are written. The stories an article left and joined both get fresh counts
  (`refresh_story_stats`) and a fresh `last_activity_at` (newest member); a summary is redone when a story grew or
  shrank by 3 articles. Articles older than the window keep their story; an article embedded late (outage,
  backfill) is still grouped if it was ingested in the last 7 days.
- `story_similarity` is the article's title cosine to the mean of the rest of its story (None when alone); the site
  fades articles under 0.68 as "less related".
- The window is read once per run with vectors in binary (~12 MB for 6,000 articles). Grouping 7,300 articles
  takes ~15 s and ~350 MB on the CI-size host. No new dependency, no LLM, no new storage.
- The same `group()` runs in production and in `zaviot-eval`, so CI guards the code that groups real articles.
  `tests/test_stages.py` runs G2 through the stage six times as articles arrive and gets exactly the one-shot
  eval score.
- Retrain: `uv run python -m zaviot_pipeline.evaluation.train_grouping --lowo` (dev windows only, tau picked on
  dev), then `uv run zaviot-eval --write-baseline`.

## The gold set

6 windows, 3,664 real articles (2026-02 to 2026-12): quiet weekend, ordinary weekday and war outbreak day for
**dev** (G1, G2, G4: tuning allowed), busy weekday, heavy war day and two days of live feeds for **test** (G3, G5,
G6: reported only, never tuned on). Built by two independent labelers of different model families under a
written guide ([labeling-guide.md](labeling-guide.md): a story is one seminal development plus follow-ups without
a new hook), with every disagreement adjudicated and a blind cross-family audit. Details, per-window agreement
and the files: `pipeline/src/zaviot_pipeline/evaluation/data/README.md`.

Agreement between the two labelers before adjudication (pairwise kappa): G1 .929, G2 .919, G3 .939, G4 .381,
G5 .880, G6 .834. Blind audit of 240 stratified pairs (90 random same-story, 60 least-similar same-story,
90 most-similar different-story): 88% agreement (kappa 0.75); a second adjudication of the 27 disagreements fixed
2 articles.
On the war-outbreak day the labelers disagreed about granularity (one lumped every opening-strike development),
so that window's gold is the least certain.

## Results

Pairwise F1 counts every pair of articles put together (strict: most articles are singletons, which flatters
B-cubed for every method). Roundups and non-events are grouped but not scored.

### Held-out test windows (G3 busy weekday / G5 heavy war day / G6 live feeds)

Every approach trained on all three dev windows, every parameter chosen on dev, then scored once on test
(`model2/eval/run_dev.py --test`; the shipped row is also exactly what `zaviot-eval` reports).

| Approach | pairwise F1 G3 / G5 / G6 | **mean** | B-cubed | P / R | extra $ / month |
|---|---|---|---|---|---|
| Before: bge-m3 title, online centroid, cos 0.64 | .659 / .383 / .366 | 0.469 | 0.893 | .72 / .36 | 0 |
| Same, threshold tuned on dev: title / title + lead vectors | — | 0.469 / 0.484 | 0.893 / 0.889 | | 0 |
| Learned online join (LightGBM, teacher-forced replay) | .851 / .373 / .397 | 0.540 | 0.911 | .68 / .47 | 0 |
| Online join on pair probabilities: avg / top-3 / max / top-3 + merge pass | | .589 / .580 / .605 / .584 | ~0.91 | | 0 |
| Learned online join + merge/split pass | .872 / .439 / .471 | 0.594 | 0.916 | .64 / .56 | 0 |
| Linear adapter on title vectors + cosine | .581 / .268 / .269 | 0.373 | 0.876 | .83 / .25 | 0 |
| Batch: pair LightGBM, 11 features incl. NER and title+lead vectors, average linkage | .855 / .463 / .542 | 0.620 | 0.917 | .79 / .53 | 0 |
| **Shipped: batch pair LR, 7 features, candidates title ∪ TF-IDF, average linkage** | **.875 / .512 / .523** | **0.637** | **0.910** | .74 / .58 | **0** |
| Shipped, LightGBM instead of LR | .888 / .506 / .481 | 0.625 | 0.892 | .66 / .60 | 0 |
| Shipped + title+lead vector feature (a second embedding per article) | .879 / .469 / .539 | 0.629 | 0.921 | .78 / .55 | 0 |
| Shipped + LLM event key feature (Gemini 3.5 Flash-Lite) | .907 / .496 / .509 | 0.637 | 0.921 | .75 / .57 | 4.8-7.4 |
| Shipped + LLM judge on near-miss story pairs | not run on test: lost on both fully judged dev windows | | | | ~1 |

Production cost of the shipped method: ~15 s and ~350 MB per run for a 7,300-article window on a 4-core host;
it runs inside the existing pipeline job.

### Dev windows, leave one window out (G1 quiet weekend / G2 weekday / G4 war outbreak day)

Train on two dev windows, choose parameters on them, score the third. This is what decided the design.

| Approach | mean pairwise F1 | notes |
|---|---|---|
| Before: online centroid, cos 0.64 | 0.470 | G1 .61, G2 .60, G4 .20; depends on arrival order (G2 .59-.69) |
| Threshold tuned: title / title + lead vectors | 0.384 / 0.422 | the best threshold does not transfer between windows |
| Learned online join, LR / LightGBM | 0.429 / 0.474 | |
| Online join on pair probabilities, avg / top-3 / max / top-3 + merge | .524 / .511 / .498 / .540 | |
| Learned online + merge/split pass | 0.440 | |
| Linear adapter + cosine | 0.370 | precision .89, recall .25 |
| Batch pair LightGBM (11 features) + linkage: average / weighted / complete / single | .567 / .579 / .471 / .522 | Louvain .298, pivot .470 |
| Its ablations: no NER / no numbers / no TF-IDF / no time / no outlet | .591 / .489 / .498 / .569 / .570 | NER hurt, so it was dropped |
| Feasible LR (7 features), candidates by title+lead vec / title / TF-IDF / title ∪ TF-IDF | .605 / .616 / .609 / **.625** | **shipped**: G1 .789, G2 .818, G4 .268 |
| + LLM event key feature | 0.648 (title+lead candidates) | the dev gain did not hold on test |
| + LLM judge on near-miss pairs (band 0.5-1 × tau) | G1 .642 vs .756, G2 .794 vs .811 | over-merges; G1, G2 fully judged (172 calls), G4 cut short by rate limits |

### What the numbers say
- The gain comes from three things, each measured on dev: re-deciding the whole window instead of one article at
  a time (the same pair model joined online scores 0.50-0.54, batch average linkage 0.57), lexical evidence from
  title + lead (dropping TF-IDF: -0.07) and numbers (-0.08), and a model of pair evidence instead of one cosine
  bar.
- Errors are still mostly splits (test precision 0.74, recall 0.58).
- War days stay hard (G5 0.51 on test, G4 0.27 held out on dev): the largest stories are many angles on one
  development (strike, op-eds, reactions), and their articles are not each other's nearest neighbours (G4: 27% of
  the largest story's pairs are among anyone's top-20 neighbours, mean probability 0.06). The labelers themselves
  agree least on those days.
- LLM event keys (Gemini 3.5 Flash-Lite writes "who did what, where" per article; its embedding is a pair feature)
  added 0.04 on dev but nothing on test (0.637 both; B-cubed +0.01), for $4.8-7.4 a month: left out. An LLM
  judge on near-miss pairs over-merged (G1 .756 -> .642, G2 .811 -> .794). No LLM in the grouping.

## Limits and next steps
- The gold labels are AI labels (two families, adjudicated, audited), not a newsroom's. A person reviewing 50
  audit pairs would make the war-day numbers firmer.
- Three dev windows train the pair model (34,199 pairs, 1,453 same-story): differences under ~0.03 F1 are noise.
- Next accuracy steps, in order of expected value: more dev windows from war days (G4 is the only one the model
  learns war from); a story-level pass that joins reactions and op-eds to their seminal event; re-test LLM keys
  once there are more dev windows.
