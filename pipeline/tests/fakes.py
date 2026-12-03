"""Test doubles for the pipeline's protocols."""

from __future__ import annotations

import hashlib
from collections.abc import Sequence

import numpy as np

from zaviot_pipeline.embedder import EmbeddingError, Vectors, check_vectors
from zaviot_pipeline.text import embedding_text


class FakeEmbedder:
    """Deterministic: texts sharing a `topic:` prefix land close together; others are near-orthogonal."""

    def __init__(self, dim: int = 16, *, fail: bool = False) -> None:
        self._dim = dim
        self.fail = fail
        self.calls: list[list[str]] = []

    @property
    def dim(self) -> int:
        return self._dim

    def _vec(self, seed_text: str) -> np.ndarray:
        seed = int.from_bytes(hashlib.sha1(seed_text.encode()).digest()[:8], "little")
        return np.random.default_rng(seed).normal(size=self._dim)

    def embed(self, texts: Sequence[str]) -> Vectors:
        self.calls.append(list(texts))
        if self.fail:
            raise EmbeddingError("fake model is down")
        rows = []
        for t in texts:
            t = embedding_text(t)
            topic = t.split(":", 1)[0] if ":" in t else t
            rows.append(self._vec(topic) + 0.05 * self._vec(t))
        return check_vectors(np.array(rows).reshape(len(texts), self._dim), len(texts), self._dim)
