"""Clustering and pair metrics, vectorised over the contingency table."""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
import numpy.typing as npt
from sklearn.metrics import adjusted_rand_score, average_precision_score, roc_auc_score
from sklearn.metrics.cluster import contingency_matrix


@dataclass(frozen=True, slots=True)
class ClusterScores:
    pair_precision: float
    pair_recall: float
    pair_f1: float
    bcubed_precision: float
    bcubed_recall: float
    bcubed_f1: float
    ari: float
    n_articles: int
    n_pred_clusters: int

    def as_dict(self) -> dict[str, float | int]:
        return asdict(self)


def _f1(p: float, r: float) -> float:
    return 2 * p * r / (p + r) if p + r else 0.0


def cluster_scores(pred: npt.ArrayLike, gold: npt.ArrayLike) -> ClusterScores:
    """Pairwise P/R/F1 (strict: big stories dominate), B-cubed P/R/F1 (per article) and ARI."""
    p = np.asarray(pred)
    g = np.asarray(gold)
    if p.shape != g.shape or p.ndim != 1:
        raise ValueError(f"pred {p.shape} and gold {g.shape} must be equal 1-D shapes")
    n = len(p)
    c = contingency_matrix(g, p, sparse=True).tocsr().astype(np.float64)  # rows gold, cols pred
    nij = c.data
    gold_sizes = np.asarray(c.sum(axis=1)).ravel()
    pred_sizes = np.asarray(c.sum(axis=0)).ravel()

    tp = float((nij * (nij - 1) / 2).sum())
    pred_pairs = float((pred_sizes * (pred_sizes - 1) / 2).sum())
    gold_pairs = float((gold_sizes * (gold_sizes - 1) / 2).sum())
    pp = tp / pred_pairs if pred_pairs else 0.0
    pr = tp / gold_pairs if gold_pairs else 0.0

    coo = c.tocoo()
    sq = coo.data**2
    bp = float((sq / pred_sizes[coo.col]).sum() / n)
    br = float((sq / gold_sizes[coo.row]).sum() / n)
    return ClusterScores(
        pair_precision=pp,
        pair_recall=pr,
        pair_f1=_f1(pp, pr),
        bcubed_precision=bp,
        bcubed_recall=br,
        bcubed_f1=_f1(bp, br),
        ari=float(adjusted_rand_score(g, p)),
        n_articles=n,
        n_pred_clusters=len(pred_sizes),
    )


@dataclass(frozen=True, slots=True)
class PairScores:
    auc: float
    average_precision: float
    n_pairs: int
    n_positive: int


def pair_scores(similarity: npt.ArrayLike, label: npt.ArrayLike) -> PairScores:
    """Threshold-free quality of a similarity score on labelled same-story / different-story pairs."""
    s = np.asarray(similarity, dtype=np.float64)
    y = np.asarray(label, dtype=np.int64)
    return PairScores(
        auc=float(roc_auc_score(y, s)),
        average_precision=float(average_precision_score(y, s)),
        n_pairs=len(y),
        n_positive=int(y.sum()),
    )


def gold_labels(n: int, groups: list[list[int]]) -> npt.NDArray[np.int64]:
    """Gold groups (lists of article indices) -> one label per article; unlisted articles are singletons."""
    lab = np.arange(n, dtype=np.int64) + n
    for k, grp in enumerate(groups):
        lab[np.asarray(grp, dtype=np.int64)] = k
    return lab
