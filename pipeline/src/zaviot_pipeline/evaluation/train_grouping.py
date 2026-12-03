"""Train the story-grouping pair model on the gold set's dev windows and write `grouping_model.json`.

    uv run python -m zaviot_pipeline.evaluation.train_grouping          # fit, pick tau, write the model
    uv run python -m zaviot_pipeline.evaluation.train_grouping --lowo   # first: leave-one-window-out on dev
    uv run python -m zaviot_pipeline.evaluation.train_grouping --dry    # fit and print, write nothing

Only dev windows are read. Test windows are for `zaviot-eval` to report, never to fit or tune on.
The pairs a window trains on are its candidate pairs (the same ones grouping scores), labelled same-story when
both articles are in one gold story; unscored articles count as singletons.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from dataclasses import replace

import numpy as np
import numpy.typing as npt
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from zaviot_pipeline.config import Settings
from zaviot_pipeline.evaluation.fixture import VectorStore, Window, load_fixture, window_articles
from zaviot_pipeline.evaluation.metrics import cluster_scores, gold_labels
from zaviot_pipeline.grouping import (
    FEATURES,
    MODEL_PATH,
    GroupArticle,
    PairModel,
    Signals,
    average_link,
    candidate_pairs,
    pair_features,
    score_pairs,
)

K = 20  # neighbours per article per signal; 40 measured no better
TAUS = tuple(float(t) for t in np.round(np.arange(0.04, 0.61, 0.04), 2))
C = 1.0  # logistic regression regularisation (sklearn default)


def training_pairs(
    arts: Sequence[GroupArticle], gold: npt.NDArray[np.int64], window_hours: float
) -> tuple[npt.NDArray[np.float64], npt.NDArray[np.int64]]:
    s = Signals.of(arts)
    ii, jj = candidate_pairs(s, K, window_hours)
    return pair_features(s, ii, jj), (gold[ii] == gold[jj]).astype(np.int64)


def fit_pairs(x: npt.NDArray[np.float64], y: npt.NDArray[np.int64]) -> PairModel:
    sc = StandardScaler().fit(x)
    lr = LogisticRegression(C=C, max_iter=2000).fit(sc.transform(x), y)
    return PairModel(
        mean=np.asarray(sc.mean_, dtype=np.float64),
        scale=np.asarray(sc.scale_, dtype=np.float64),
        coef=np.asarray(lr.coef_[0], dtype=np.float64),
        intercept=float(lr.intercept_[0]),
        tau=0.0,
        k=K,
        meta={},
    )


def pick_tau(model: PairModel, data: list[tuple[Window, list[GroupArticle]]], window_hours: float) -> float:
    """The grid tau with the best mean pairwise F1 over the given windows (first on ties)."""
    scored = []
    for w, arts in data:
        ii, jj, p = score_pairs(arts, model, window_hours)
        gold = gold_labels(len(arts), w.groups)
        scored.append((w.scored, gold, ii, jj, p, len(arts)))
    best, best_f = TAUS[0], -1.0
    for t in TAUS:
        f = float(
            np.mean(
                [
                    cluster_scores(average_link(n, ii, jj, p, t)[m], g[m]).pair_f1
                    for m, g, ii, jj, p, n in scored
                ]
            )
        )
        if f > best_f:
            best, best_f = t, f
    return best


def train(data: list[tuple[Window, list[GroupArticle]]], window_hours: float) -> PairModel:
    xs, ys = [], []
    for w, arts in data:
        x, y = training_pairs(arts, gold_labels(len(arts), w.groups), window_hours)
        xs.append(x)
        ys.append(y)
    model = fit_pairs(np.vstack(xs), np.concatenate(ys))
    tau = pick_tau(model, data, window_hours)
    return replace(
        model,
        tau=tau,
        meta={
            "trained_on": [w.name for w, _ in data],
            "pairs": int(sum(len(y) for y in ys)),
            "positive_pairs": int(sum(int(y.sum()) for y in ys)),
            "features": list(FEATURES),
            "C": C,
            "taus_searched": [TAUS[0], TAUS[-1]],
        },
    )


def lowo(data: list[tuple[Window, list[GroupArticle]]], window_hours: float) -> dict[str, dict[str, float]]:
    """Leave one dev window out: train and pick tau on the others, score the held-out one."""
    out: dict[str, dict[str, float]] = {}
    for k, (w, arts) in enumerate(data):
        model = train([d for j, d in enumerate(data) if j != k], window_hours)
        ii, jj, p = score_pairs(arts, model, window_hours)
        pred = average_link(len(arts), ii, jj, p, model.tau)
        gold = gold_labels(len(arts), w.groups)
        sc = cluster_scores(pred[w.scored], gold[w.scored])
        out[w.name] = {"tau": model.tau, "pair_f1": sc.pair_f1, "bcubed_f1": sc.bcubed_f1}
        print(f"  LOWO {w.name}: tau {model.tau:.2f} pairwise F1 {sc.pair_f1:.3f} B3 {sc.bcubed_f1:.3f}")
    print(f"  LOWO mean pairwise F1 {np.mean([v['pair_f1'] for v in out.values()]):.3f}")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Train the story-grouping pair model on the dev windows.")
    ap.add_argument("--lowo", action="store_true", help="also report leave-one-window-out scores on dev")
    ap.add_argument("--dry", action="store_true", help="do not write the model")
    a = ap.parse_args(argv)

    settings = Settings()
    fx = load_fixture()
    store = VectorStore.from_npz()
    data = [(w, window_articles(w, store)) for w in fx.windows if w.split == "dev"]
    print(f"dev windows: {', '.join(w.name for w, _ in data)}")
    meta_lowo = lowo(data, settings.window_hours) if a.lowo else None
    model = train(data, settings.window_hours)
    if meta_lowo is not None:
        model = replace(model, meta=model.meta | {"lowo_dev": meta_lowo})
    print(
        f"model: tau {model.tau:.2f}, {model.meta['pairs']} pairs ({model.meta['positive_pairs']} same-story)"
    )
    print("coef " + json.dumps(dict(zip(FEATURES, np.round(model.coef, 3).tolist(), strict=True))))
    if not a.dry:
        MODEL_PATH.write_text(model.to_json(), encoding="utf-8")
        print(f"written: {MODEL_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
