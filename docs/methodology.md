# How Zaviot Hadashot groups the news, and how well it works

Zaviot Hadashot collects headlines from Israeli news outlets, puts the articles about the same event into one
story, and shows who covered it, from which side, and how. This page explains how articles are grouped into
stories, how we measured whether the grouping is right, and what we found, including where it is still weak.
Engineering details: [clustering.md](clustering.md).

## What counts as one story

A story is one development in the news (a strike, a vote, an indictment, a match), plus the follow-ups that add
no new development of their own: reactions, analysis and opinion about it. A new development, even on the same
topic, is a new story. Two articles on the same topic are not the same story by default; "related" is not
"same". The full rules, with examples, are in our [labeling guide](labeling-guide.md).

## How articles are grouped

1. Every headline is turned into a "meaning vector" by an open multilingual model (bge-m3), on an ordinary
   processor.
2. For each article we find its 20 closest articles from the last 72 hours: closest in headline meaning, and
   closest in shared wording of the headline and the opening paragraph.
3. For each such pair, a small model estimates the chance that both articles report the same development, from:
   how similar the headlines are, shared wording, shared or conflicting numbers (casualties, sums, scores), the
   time between them, and whether both come from the same outlet.
4. Articles are then merged bottom-up: two groups join while the average chance across all pairs between them is
   at least 0.12 (pairs that were never compared count as 0, so a big group needs broad support to absorb
   anything).
5. Every run (every 15 minutes) regroups the whole 72-hour window, so an article can move to a better story as
   more reporting arrives. A story is shown only once two different outlets have covered it.

The small model was trained on three of the six windows of our gold set (below) and never saw the other three,
which are the ones we report results on.

## How we measured it

We built a gold set (the answer key) of 3,664 real articles from six time windows between February and December
2026: a quiet weekend, an ordinary weekday, a busy weekday, the day the war with Iran broke out, a heavy war day,
and two days of live feeds.

- Each window was split into stories twice, independently, by two AI models from different companies (Anthropic's
  Claude and OpenAI's GPT), each following the written guide, after a 20-question calibration quiz (where they
  missed, the guide was clarified before labelling).
- Before any disagreement was settled, their agreement (pairwise kappa, where 1 is perfect and 0 is chance) was
  0.83-0.94 in five windows and 0.38 on the war-outbreak day, where they drew the guide's line between "one
  development" and "a new development" differently.
- Every disagreement was decided by a third model instance, rule by rule. Then a model from the other company
  re-checked 240 sampled pairs blind (without seeing the answer; most chosen to be hard) and agreed on 88%; a
  second ruling on the 27 disagreements kept 25 and fixed 2 articles.
- Roundups (a list of several unrelated items) and non-news items are grouped like everything else but left out
  of the score.

The main score is **pairwise F1**. For every pair of articles we ask whether they belong in the same story. Of
the pairs our grouping put together, how many really belong together (precision)? Of the pairs that belong
together, how many did our grouping put together (recall)? F1 combines the two; it runs from 0 to 1. It is strict:
one wrong merge of two large stories costs many pairs.

## Results

On the three windows the model never trained on:

| Window | Old method (headline similarity only) | Current method |
|---|---|---|
| Busy weekday (26 Feb) | 0.66 | **0.88** |
| Heavy war day (5 Mar) | 0.38 | **0.51** |
| Live feeds (2-3 Dec) | 0.37 | **0.52** |
| **Average** | 0.47 | **0.64** |

- For scale: each labeler alone, scored against the final answer, gets 0.95-0.99 on the busy weekday and
  0.90-0.97 on the war and live-feed days. On war days our grouping is still well below a careful reader.
- When the grouping errs, it mostly leaves one story split into several cards (74% of the pairs it merges are
  right; it finds 58% of the pairs it should merge), rather than merging different events.
- War days remain the hardest case (the day the war broke out was also where the two labelers disagreed most):
  dozens of articles describe one development from
  very different angles (the strike, the analysis, the op-eds), and they do not look alike.

These numbers are re-checked on every change to the grouping code; a change that lowers them by more than 2
points fails the automatic check that runs on every change.

## Limits

- The gold set was labelled by AI models under strict rules, checked against each other and audited blind, not by
  a newsroom. We publish the guide and the agreement numbers so the method can be judged.
- Six windows is a small sample; differences of a few points are within noise.
- An article whose headline is far from the rest of its story is shown faded as "less related". On our dev
  windows, 61% of the faded articles were indeed misplaced.
- We tested two ways of adding a large AI model: writing a one-line event summary for every article, and asking
  it about borderline pairs of stories. The first helped on the windows we tuned on but not on the held-out ones;
  the second merged too much. Neither is used: the grouping runs without any AI service.
