"""Clustering metrics, vectorised over the contingency table."""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
import numpy.typing as npt
from scipy.optimize import linear_sum_assignment
from sklearn.metrics import adjusted_rand_score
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
    ceaf_e: float  # entity-level F1 under the best one-to-one story matching (CoNLL coreference)
    pair_f1_wo_largest: float  # pairwise F1 without the largest gold story (war days: one mega-story)
    n_articles: int
    n_pred_clusters: int

    def as_dict(self) -> dict[str, float | int]:
        return asdict(self)


def _f1(p: float, r: float) -> float:
    return 2 * p * r / (p + r) if p + r else 0.0


def _pair_f1(
    row: npt.NDArray[np.int64], col: npt.NDArray[np.int64], nij: npt.NDArray[np.float64]
) -> tuple[float, float, float]:
    """Pairwise precision, recall, F1 from contingency entries (gold row, pred col, count)."""
    gold_sizes = np.bincount(row, weights=nij)
    pred_sizes = np.bincount(col, weights=nij)
    tp = float((nij * (nij - 1) / 2).sum())
    pred_pairs = float((pred_sizes * (pred_sizes - 1) / 2).sum())
    gold_pairs = float((gold_sizes * (gold_sizes - 1) / 2).sum())
    pp = tp / pred_pairs if pred_pairs else 0.0
    pr = tp / gold_pairs if gold_pairs else 0.0
    return pp, pr, _f1(pp, pr)


def ceaf_e(pred: npt.ArrayLike, gold: npt.ArrayLike) -> float:
    """CEAF-e: stories matched one-to-one maximising sum of 2|G∩P|/(|G|+|P|); F1 of that over both counts."""
    c = contingency_matrix(np.asarray(gold), np.asarray(pred), sparse=True).tocsr().astype(np.float64)
    gs = np.asarray(c.sum(axis=1)).ravel()
    ps = np.asarray(c.sum(axis=0)).ravel()
    coo = c.tocoo()
    # only overlapping stories can score > 0: solve the assignment on that sub-table
    rows, cols = np.unique(coo.row), np.unique(coo.col)
    ri = {r: k for k, r in enumerate(rows)}
    ci = {q: k for k, q in enumerate(cols)}
    phi = np.zeros((len(rows), len(cols)))
    for r, q, v in zip(coo.row, coo.col, coo.data, strict=True):
        phi[ri[r], ci[q]] = 2 * v / (gs[r] + ps[q])
    a, b = linear_sum_assignment(-phi)
    total = float(phi[a, b].sum())
    p, r = total / len(ps), total / len(gs)
    return _f1(p, r)


def cluster_scores(pred: npt.ArrayLike, gold: npt.ArrayLike) -> ClusterScores:
    """Pairwise P/R/F1 (strict: big stories dominate), B-cubed P/R/F1 (per article), ARI, CEAF-e, and
    pairwise F1 without the largest gold story."""
    p = np.asarray(pred)
    g = np.asarray(gold)
    if p.shape != g.shape or p.ndim != 1:
        raise ValueError(f"pred {p.shape} and gold {g.shape} must be equal 1-D shapes")
    n = len(p)
    c = contingency_matrix(g, p, sparse=True).tocsr().astype(np.float64)  # rows gold, cols pred
    gold_sizes = np.asarray(c.sum(axis=1)).ravel()
    pred_sizes = np.asarray(c.sum(axis=0)).ravel()
    coo = c.tocoo()
    row, col, nij = coo.row.astype(np.int64), coo.col.astype(np.int64), coo.data
    pp, pr, pf1 = _pair_f1(row, col, nij)
    keep = row != int(np.argmax(gold_sizes))
    pf1_wo = _pair_f1(row[keep], col[keep], nij[keep])[2]

    sq = coo.data**2
    bp = float((sq / pred_sizes[coo.col]).sum() / n)
    br = float((sq / gold_sizes[coo.row]).sum() / n)
    return ClusterScores(
        pair_precision=pp,
        pair_recall=pr,
        pair_f1=pf1,
        bcubed_precision=bp,
        bcubed_recall=br,
        bcubed_f1=_f1(bp, br),
        ari=float(adjusted_rand_score(g, p)),
        ceaf_e=ceaf_e(p, g),
        pair_f1_wo_largest=pf1_wo,
        n_articles=n,
        n_pred_clusters=len(pred_sizes),
    )


def gold_labels(n: int, groups: list[list[int]]) -> npt.NDArray[np.int64]:
    """Gold groups (lists of article indices) -> one label per article; unlisted articles are singletons."""
    lab = np.arange(n, dtype=np.int64) + n
    for k, grp in enumerate(groups):
        lab[np.asarray(grp, dtype=np.int64)] = k
    return lab
