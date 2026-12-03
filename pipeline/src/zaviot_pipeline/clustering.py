"""Online centroid clustering of articles into stories.

Each article, in time order, joins the most similar story that was active within `window_hours` of it
if cosine(article, story centroid) >= `threshold`; otherwise it starts a new story (singletons are stories).
A story's centroid is the mean of its members' unit vectors, so `cos = (e . sum) / ||sum||`.

The same class runs in production (`stages.cluster`) and in the eval (`zaviot-eval`), so CI guards the exact
code that groups real articles. Research and the threshold choice: docs/clustering.md.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
import numpy.typing as npt

F64 = npt.NDArray[np.float64]


@dataclass(frozen=True, slots=True)
class StorySeed:
    """An existing story loaded from the DB: its member-vector sum, size and last activity (epoch hours)."""

    story_id: str
    centroid_sum: npt.NDArray[np.floating]
    size: int
    last_hours: float


@dataclass(frozen=True, slots=True)
class Assignment:
    """Result for one article: index into the cluster table, whether that cluster is new, and the score."""

    cluster: int
    similarity: float | None  # cosine to the centroid it joined; None when it started a new story


class OnlineClusterer:
    def __init__(self, dim: int, *, threshold: float = 0.64, window_hours: float = 72.0) -> None:
        self.dim = dim
        self.threshold = threshold
        self.window_hours = window_hours
        self._sums: F64 = np.zeros((64, dim))
        self._norms: F64 = np.zeros(64)
        self._last: F64 = np.zeros(64)
        self._size = np.zeros(64, dtype=np.int64)
        self.story_ids: list[str | None] = []  # None = created in this run

    # ------------------------------------------------------------------ state
    @property
    def n_clusters(self) -> int:
        return len(self.story_ids)

    def _grow(self) -> None:
        cap = len(self._norms)
        if self.n_clusters < cap:
            return
        self._sums = np.vstack([self._sums, np.zeros((cap, self.dim))])
        self._norms = np.concatenate([self._norms, np.zeros(cap)])
        self._last = np.concatenate([self._last, np.zeros(cap)])
        self._size = np.concatenate([self._size, np.zeros(cap, dtype=np.int64)])

    def _new(self, story_id: str | None, vec_sum: npt.NDArray[np.floating], size: int, hours: float) -> int:
        self._grow()
        k = self.n_clusters
        self._sums[k] = vec_sum
        self._norms[k] = float(np.linalg.norm(vec_sum))
        self._last[k] = hours
        self._size[k] = size
        self.story_ids.append(story_id)
        return k

    def load(self, seeds: Sequence[StorySeed]) -> None:
        for s in seeds:
            ok = s.size >= 1 and s.centroid_sum.shape == (self.dim,) and np.isfinite(s.centroid_sum).all()
            if not ok or float(np.linalg.norm(s.centroid_sum)) < 1e-9:
                raise ValueError(f"bad story seed {s.story_id}: size {s.size}, shape {s.centroid_sum.shape}")
            self._new(s.story_id, np.asarray(s.centroid_sum, dtype=np.float64), s.size, s.last_hours)

    def centroid(self, k: int) -> F64:
        """Mean member vector of cluster k (what the DB stores)."""
        return self._sums[k] / self._size[k]

    def size(self, k: int) -> int:
        return int(self._size[k])

    def last_hours(self, k: int) -> float:
        return float(self._last[k])

    # ------------------------------------------------------------------ assignment
    def add(self, vec: npt.NDArray[np.floating], hours: float) -> Assignment:
        """Assign one unit vector observed at `hours` (epoch hours)."""
        v = np.asarray(vec, dtype=np.float64)
        n = self.n_clusters
        if n:
            sims = (self._sums[:n] @ v) / self._norms[:n]
            # abs(): a late-arriving older article must not join a story whose activity is days later
            sims[np.abs(hours - self._last[:n]) > self.window_hours] = -np.inf
            k = int(np.argmax(sims))
            best = float(sims[k])
            if best >= self.threshold:
                self._sums[k] += v
                self._norms[k] = float(np.linalg.norm(self._sums[k]))
                self._size[k] += 1
                self._last[k] = max(self._last[k], hours)
                return Assignment(k, best)
        return Assignment(self._new(None, v, 1, hours), None)

    def add_many(self, vecs: npt.NDArray[np.floating], hours: npt.NDArray[np.floating]) -> list[Assignment]:
        """Assign many articles in time order (stable for ties); results come back in input order."""
        out: list[Assignment | None] = [None] * len(vecs)
        for i in np.argsort(hours, kind="stable"):
            out[int(i)] = self.add(vecs[i], float(hours[i]))
        return [a for a in out if a is not None]


def cluster_labels(
    vecs: npt.NDArray[np.floating],
    hours: npt.NDArray[np.floating],
    *,
    threshold: float = 0.64,
    window_hours: float = 72.0,
) -> npt.NDArray[np.int64]:
    """Convenience for evaluation: cluster a fresh window, return one label per article."""
    c = OnlineClusterer(vecs.shape[1], threshold=threshold, window_hours=window_hours)
    return np.array([a.cluster for a in c.add_many(vecs, hours)], dtype=np.int64)
