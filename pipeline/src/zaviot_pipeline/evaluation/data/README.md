# Eval fixture: the story-grouping gold set (v2, 2026-12-03)

| File | What |
|---|---|
| `gold.json` | 6 windows, 3,664 real articles from the Zaviot DB (outlet, publication time, headline, first 300 chars of the lead where the page was readable). Per window: gold `stories` (lists of article indices, 2+ articles; every other article is its own story), `story_events` (one line per story), `unscored` (roundups and non-events: grouped like any article, left out of the scores), `split` (`dev` may be tuned on, `test` only reported), and the labelers' agreement before adjudication. |
| `vectors.npz` | bge-m3 dense title vectors (float16, the precision of the production `halfvec` column), keyed by sha1 of the embedded text. `uv run zaviot-eval --refresh-vectors` rebuilds them with the production embedder. |
| `baseline.json` | The numbers CI holds the line on (`zaviot-eval --check`: no guarded pairwise / B-cubed F1 may drop more than 2 pts). Rewrite with `uv run zaviot-eval --write-baseline` after an intended change. |

| Window | Split | Dates (Israel time) | Regime | Articles | Gold stories | Unscored | Agreement before adjudication (pairwise kappa) |
|---|---|---|---|---|---|---|---|
| G1 | dev | Fri 13 - Sat 14 Feb 2026 | quiet weekend | 481 | 44 | 39 | 0.929 |
| G2 | dev | Tue 10 Feb 2026 | ordinary weekday | 443 | 47 | 28 | 0.919 |
| G4 | dev | Sat 28 Feb 2026 | war outbreak day | 519 | 55 | 78 | 0.381 |
| G3 | test | Thu 26 Feb 2026 | busy weekday before the war | 582 | 58 | 67 | 0.939 |
| G5 | test | Thu 5 Mar 2026 | heavy war day | 801 | 93 | 85 | 0.880 |
| G6 | test | 2 - 3 Dec 2026 (to 18:30) | live feeds | 838 | 111 | 60 | 0.834 |

**How it was built** (guide: `docs/labeling-guide.md`): a written guide (`docs/labeling-guide.md`:
a story is one seminal development, TDT style, with 15 rules of interpretation), a 20-item calibration quiz every
labeler passed first, two independent labelers per window from different model families (Claude Opus 5.5 reading
in time order, GPT-6.2 reading by outlet), every disagreement adjudicated unit by unit by a third model instance
citing the rule, then a blind cross-family audit of 240 stratified pairs (88 % agreement, kappa 0.75 on the hard
sample) with a second adjudication round that fixed 2 articles. No system output was shown to any labeler; the
windows do not overlap the windows the old 0.64 threshold was tuned on.

The old fixture (two agent-labelled windows plus 251 hand-labelled pairs) is retired: the pairs were judged not
trustworthy enough to steer decisions.
