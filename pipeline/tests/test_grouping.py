from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from scipy.cluster.hierarchy import fcluster, linkage
from scipy.spatial.distance import squareform
from sklearn.metrics import adjusted_rand_score

from zaviot_pipeline.grouping import (
    FEATURES,
    GroupArticle,
    PairModel,
    Signals,
    average_link,
    candidate_pairs,
    carry_story_ids,
    group,
    grouping_text,
    numbers,
    similarity_to_rest,
)


def _scipy_average(n: int, ii: np.ndarray, jj: np.ndarray, p: np.ndarray, tau: float) -> np.ndarray:
    sim = np.zeros((n, n))
    sim[ii, jj] = p
    sim[jj, ii] = p
    dist = 1.0 - sim
    np.fill_diagonal(dist, 0.0)
    z = linkage(squareform(dist, checks=False), method="average")
    return fcluster(z, t=1.0 - tau, criterion="distance")


@pytest.mark.parametrize("seed", range(5))
def test_sparse_average_link_equals_scipy(seed: int) -> None:
    rng = np.random.default_rng(seed)
    n = 120
    ii, jj = np.triu_indices(n, 1)
    keep = rng.random(len(ii)) < 0.08  # a sparse graph: most pairs are missing (= 0)
    ii, jj = ii[keep], jj[keep]
    groups = rng.integers(0, 25, n)
    p = np.where(groups[ii] == groups[jj], rng.uniform(0.3, 1.0, len(ii)), rng.uniform(0.0, 0.4, len(ii)))
    for tau in (0.08, 0.2, 0.5):
        ours = average_link(n, ii, jj, p, tau)
        assert adjusted_rand_score(ours, _scipy_average(n, ii, jj, p, tau)) == 1.0


def test_average_link_edge_cases() -> None:
    e = np.zeros(0, np.int64)
    assert average_link(0, e, e, np.zeros(0), 0.5).tolist() == []
    assert average_link(3, e, e, np.zeros(0), 0.5).tolist() == [0, 1, 2]
    # a chain: 0-1 strong, 1-2 strong, 0-2 missing -> {0,1} then mean(1-2, 0-2=0) = 0.45 < 0.5
    ii, jj, p = np.array([0, 1]), np.array([1, 2]), np.array([0.95, 0.9])
    lab = average_link(3, ii, jj, p, 0.5)
    assert lab[0] == lab[1] != lab[2]
    assert len(set(average_link(3, ii, jj, p, 0.4).tolist())) == 1


def test_numbers_keep_facts_drop_years_and_single_digits() -> None:
    assert numbers("1,500 הרוגים ו-3 פצועים ב-2026, ירי של 120 רקטות, 7.5 מיליארד") == {"1500", "120"}
    assert numbers("12.5% ו-40") == {"12.5", "40"}


def test_grouping_text_reads_the_lead_start() -> None:
    assert grouping_text("  כותרת  ראשית ", None) == "כותרת ראשית"
    assert grouping_text("כותרת", "פתיח   ארוך " * 100).startswith("כותרת. פתיח ארוך")
    assert len(grouping_text("כ", "x" * 1000)) == len("כ. ") + 300


def _arts(vecs: list[list[float]], hours: list[float], titles: list[str] | None = None) -> list[GroupArticle]:
    titles = titles or [f"title {k}" for k in range(len(vecs))]
    out = []
    for k, (v, h) in enumerate(zip(vecs, hours, strict=True)):
        u = np.asarray(v, dtype=np.float32)
        out.append(GroupArticle(str(k), titles[k], None, h, f"s{k % 3}", u / np.linalg.norm(u)))
    return out


def test_candidate_pairs_are_unique_ordered_and_inside_the_window() -> None:
    rng = np.random.default_rng(0)
    n = 60
    arts = _arts(rng.normal(size=(n, 8)).tolist(), np.linspace(0, 200, n).tolist())
    s = Signals.of(arts)
    ii, jj = candidate_pairs(s, k=5, window_hours=72, chunk=7)  # chunking must not change the answer
    assert np.all(ii < jj)
    assert len(set(zip(ii.tolist(), jj.tolist(), strict=True))) == len(ii)
    assert np.all(np.abs(s.hours[ii] - s.hours[jj]) <= 72)
    ii2, jj2 = candidate_pairs(s, k=5, window_hours=72)
    assert (ii.tolist(), jj.tolist()) == (ii2.tolist(), jj2.tolist())
    # every article's nearest title neighbour inside the window is a candidate
    sim = s.V @ s.V.T
    np.fill_diagonal(sim, -np.inf)
    sim[np.abs(s.hours[:, None] - s.hours[None, :]) > 72] = -np.inf
    pairs = set(zip(ii.tolist(), jj.tolist(), strict=True))
    for a in range(n):
        b = int(np.argmax(sim[a]))
        assert (min(a, b), max(a, b)) in pairs


def test_carry_story_ids_by_largest_overlap() -> None:
    labels = np.array([0, 0, 0, 1, 1, 2, 3])
    current = ["s1", "s1", "s2", "s1", "s1", None, "s2"]
    # groups 0 and 1 both hold two s1 articles: the lower label wins the tie, group 1 gets a new story;
    # group 0 already has s1, so s2 goes to group 3; group 2 holds only a new article
    assert carry_story_ids(labels, current) == ["s1", None, None, "s2"]
    assert carry_story_ids(np.zeros(0, np.int64), []) == []


def _model(tau: float = 0.4) -> PairModel:
    coef = np.zeros(len(FEATURES))
    coef[FEATURES.index("cos_title")] = 50.0
    return PairModel(np.zeros(len(FEATURES)), np.ones(len(FEATURES)), coef, -40.0, tau, 20, {})


def test_group() -> None:
    arts = _arts([[1, 0, 0], [0.99, 0.1, 0], [0, 1, 0], [0, 0, 1]], [0, 1, 2, 3])
    g = group(arts, _model(), window_hours=72)
    assert g.labels[0] == g.labels[1]
    assert len(set(g.labels.tolist())) == 3
    assert group(arts[:1], _model(), window_hours=72).labels.tolist() == [0]
    assert group([], _model(), window_hours=72).labels.tolist() == []
    # time window: the same pair 100 h apart is never linked
    far = _arts([[1, 0, 0], [0.99, 0.1, 0]], [0, 100])
    assert len(set(group(far, _model(), window_hours=72).labels.tolist())) == 2


def test_similarity_to_the_rest_of_the_story() -> None:
    v = np.array([[1, 0], [0.6, 0.8], [0.8, 0.6], [0, 1]], dtype=np.float32)
    sim = similarity_to_rest(np.array([0, 0, 0, 1]), v)
    rest0 = v[1] + v[2]
    assert sim[0] == pytest.approx(float(v[0] @ rest0 / np.linalg.norm(rest0)))
    assert sim[3] is None  # alone in its story
    pair = similarity_to_rest(np.array([0, 0]), v[:2])
    assert pair == [pytest.approx(0.6), pytest.approx(0.6)]  # two articles: their cosine


def test_model_json_round_trip(tmp_path: Path) -> None:
    m = _model()
    p = tmp_path / "m.json"
    p.write_text(m.to_json())
    back = PairModel.load(p)
    x = np.random.default_rng(0).normal(size=(10, len(FEATURES)))
    np.testing.assert_allclose(back.proba(x), m.proba(x))
    bad = json.loads(m.to_json()) | {"features": ["cos_title"]}
    p.write_text(json.dumps(bad))
    with pytest.raises(ValueError, match="features"):
        PairModel.load(p)


def test_shipped_model_loads() -> None:
    m = PairModel.load()
    assert 0 < m.tau < 1
    assert m.coef[FEATURES.index("cos_title")] > 0  # more similar titles -> more likely the same story
    assert m.meta["trained_on"] == ["G1", "G2", "G4"]  # dev windows only
