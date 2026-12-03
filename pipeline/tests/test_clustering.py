from __future__ import annotations

import numpy as np
import numpy.typing as npt
import pytest

from zaviot_pipeline.clustering import OnlineClusterer, StorySeed, cluster_labels


def unit(*xs: float) -> npt.NDArray[np.float64]:
    v = np.array(xs, dtype=np.float64)
    return v / np.linalg.norm(v)


def research_online(
    e: npt.NDArray[np.float64], hours: npt.NDArray[np.float64], t: float, window_h: float = 72
):
    """Verbatim logic of the research implementation (model/eval/cluster_eval.py m_online)."""
    order = np.argsort(hours, kind="stable")
    cents: list[npt.NDArray[np.float64]] = []
    last: list[float] = []
    members: list[list[int]] = []
    lab = np.full(len(e), -1)
    for i in order:
        best, bs = -1, -9.0
        for k, c in enumerate(cents):
            if hours[i] - last[k] > window_h:
                continue
            s = float(e[i] @ c)
            if s > bs:
                best, bs = k, s
        if best >= 0 and bs >= t:
            members[best].append(int(i))
            c = e[members[best]].mean(0)
            cents[best] = c / np.linalg.norm(c)
            last[best] = max(last[best], float(hours[i]))
            lab[i] = best
        else:
            cents.append(e[i].copy())
            last.append(float(hours[i]))
            members.append([int(i)])
            lab[i] = len(cents) - 1
    return lab


def test_matches_research_implementation_on_random_data() -> None:
    rng = np.random.default_rng(0)
    centers = rng.normal(size=(12, 32))
    e = centers[rng.integers(0, 12, 300)] + rng.normal(scale=0.9, size=(300, 32))
    e /= np.linalg.norm(e, axis=1, keepdims=True)
    hours = rng.uniform(0, 200, 300)
    for t in (0.4, 0.55, 0.7):
        ours = cluster_labels(e, hours, threshold=t, window_hours=72)
        theirs = research_online(e, hours, t)
        assert (ours == theirs).all()


def test_joins_similar_and_splits_dissimilar() -> None:
    c = OnlineClusterer(3, threshold=0.8)
    a = c.add(unit(1, 0, 0), 0)
    b = c.add(unit(1, 0.1, 0), 1)
    d = c.add(unit(0, 1, 0), 2)
    assert a.similarity is None
    assert b.cluster == a.cluster
    assert b.similarity is not None
    assert b.similarity > 0.99
    assert d.cluster != a.cluster
    assert c.size(a.cluster) == 2
    assert c.last_hours(a.cluster) == 1


def test_window_expires_stories() -> None:
    c = OnlineClusterer(2, threshold=0.5, window_hours=72)
    first = c.add(unit(1, 0), 0)
    assert c.add(unit(1, 0), 73).cluster != first.cluster
    assert c.add(unit(1, 0), 73 + 72).cluster != first.cluster  # joins the 73 h story, not the old one


def test_old_article_does_not_join_a_much_later_story() -> None:
    c = OnlineClusterer(2, threshold=0.5, window_hours=72)
    c.load([StorySeed("s1", np.array([1.0, 0.0]), size=1, last_hours=1000)])
    assert c.add(unit(1, 0), 1000 - 80).cluster != 0
    assert c.add(unit(1, 0), 1000 - 10).cluster == 0


def test_seeded_story_is_joined_and_centroid_is_mean() -> None:
    c = OnlineClusterer(2, threshold=0.9)
    c.load([StorySeed("s1", np.array([2.0, 0.0]), size=2, last_hours=10)])
    a = c.add(unit(1, 0.05), 20)
    assert a.cluster == 0
    assert c.story_ids == ["s1"]
    assert c.size(0) == 3
    np.testing.assert_allclose(c.centroid(0), (np.array([2.0, 0]) + unit(1, 0.05)) / 3)


def test_bad_seed_rejected() -> None:
    c = OnlineClusterer(2)
    with pytest.raises(ValueError, match="bad story seed"):
        c.load([StorySeed("s", np.zeros(3), size=1, last_hours=0)])
    for bad in (np.zeros(2), np.array([np.nan, 1.0])):
        with pytest.raises(ValueError, match="bad story seed"):
            c.load([StorySeed("s", bad, size=1, last_hours=0)])


def test_add_many_returns_input_order() -> None:
    c = OnlineClusterer(2, threshold=0.9)
    res = c.add_many(np.array([unit(0, 1), unit(1, 0)]), np.array([5.0, 1.0]))
    assert [r.cluster for r in res] == [1, 0]  # the later article is processed second


def test_grows_past_initial_capacity() -> None:
    c = OnlineClusterer(4, threshold=0.99)
    rng = np.random.default_rng(1)
    v = rng.normal(size=(200, 4))
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    c.add_many(v, np.arange(200, dtype=np.float64))
    assert c.n_clusters > 64
