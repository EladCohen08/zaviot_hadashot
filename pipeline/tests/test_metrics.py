from __future__ import annotations

import numpy as np
import pytest

from zaviot_pipeline.evaluation.metrics import cluster_scores, gold_labels, pair_scores


def naive(pred: np.ndarray, gold: np.ndarray) -> tuple[float, float, float, float]:
    """Reference O(n^2) implementation (same as the research code)."""
    n = len(gold)
    bp = br = 0.0
    for i in range(n):
        sp, sg = pred == pred[i], gold == gold[i]
        inter = (sp & sg).sum()
        bp += inter / sp.sum()
        br += inter / sg.sum()
    bp, br = bp / n, br / n
    iu = np.triu_indices(n, 1)
    sp = (pred[:, None] == pred[None, :])[iu]
    sg = (gold[:, None] == gold[None, :])[iu]
    tp = (sp & sg).sum()
    pp, pr = tp / sp.sum(), tp / sg.sum()
    return 2 * pp * pr / (pp + pr), 2 * bp * br / (bp + br), pp, pr


def test_matches_naive_reference() -> None:
    rng = np.random.default_rng(3)
    for _ in range(5):
        gold = rng.integers(0, 30, 150)
        pred = np.where(rng.random(150) < 0.7, gold, rng.integers(0, 60, 150))
        s = cluster_scores(pred, gold)
        pf1, bf1, pp, pr = naive(pred, gold)
        assert s.pair_f1 == pytest.approx(pf1)
        assert s.bcubed_f1 == pytest.approx(bf1)
        assert s.pair_precision == pytest.approx(pp)
        assert s.pair_recall == pytest.approx(pr)


def test_perfect_and_all_singletons() -> None:
    gold = np.array([0, 0, 1, 1, 2])
    assert cluster_scores(gold, gold).pair_f1 == 1.0
    s = cluster_scores(np.arange(5), gold)
    assert s.pair_f1 == 0.0
    assert s.bcubed_precision == 1.0


def test_gold_labels_singletons_are_unique() -> None:
    lab = gold_labels(5, [[0, 3]])
    assert lab[0] == lab[3]
    assert len(set(lab.tolist())) == 4


def test_pair_scores() -> None:
    s = pair_scores([0.9, 0.8, 0.2, 0.1], [1, 1, 0, 0])
    assert s.auc == 1.0
    assert s.n_positive == 2


def test_shape_mismatch() -> None:
    with pytest.raises(ValueError, match="equal"):
        cluster_scores(np.zeros(3), np.zeros(4))
