"""Sentence embedders. Production uses bge-m3 on CPU; tests use a deterministic fake."""

from __future__ import annotations

import logging
import os
import time
from collections.abc import Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

import numpy as np
import numpy.typing as npt

from zaviot_pipeline.text import embedding_text

if TYPE_CHECKING:
    from sentence_transformers import SentenceTransformer

log = logging.getLogger(__name__)

Vectors = npt.NDArray[np.float32]


class EmbeddingError(RuntimeError):
    """The model failed or returned something unusable. Never swallowed: the stage aborts."""


class Embedder(Protocol):
    @property
    def dim(self) -> int: ...

    def embed(self, texts: Sequence[str]) -> Vectors:
        """L2-normalised float32 matrix [len(texts), dim]. Raises EmbeddingError on failure."""
        ...


def check_vectors(v: npt.NDArray[np.floating], n: int, dim: int) -> Vectors:
    """Validate model output: right shape, finite, non-zero, then L2-normalise."""
    if v.shape != (n, dim):
        raise EmbeddingError(f"expected shape {(n, dim)}, got {v.shape}")
    v = v.astype(np.float32, copy=False)
    if not np.isfinite(v).all():
        raise EmbeddingError("embedding contains NaN or inf")
    norms = np.linalg.norm(v, axis=1, keepdims=True)
    if (norms < 1e-6).any():
        raise EmbeddingError("embedding has a zero vector")
    return v / norms


class SentenceTransformerEmbedder:
    """bge-m3 (dense) through sentence-transformers on CPU. Loaded lazily, cached on disk by HF."""

    def __init__(
        self,
        model_name: str = "BAAI/bge-m3",
        *,
        batch_size: int = 32,
        max_seq_length: int = 128,
        cache_dir: Path | None = None,
        threads: int | None = None,
    ) -> None:
        self.model_name = model_name
        self.batch_size = batch_size
        self.max_seq_length = max_seq_length
        self.cache_dir = cache_dir
        self.threads = threads
        self._model: SentenceTransformer | None = None
        self._dim: int | None = None

    def _load(self) -> SentenceTransformer:
        if self._model is None:
            import torch
            from sentence_transformers import SentenceTransformer

            torch.set_num_threads(self.threads or os.cpu_count() or 4)
            t0 = time.perf_counter()
            try:
                model = SentenceTransformer(
                    self.model_name,
                    device="cpu",
                    cache_folder=str(self.cache_dir) if self.cache_dir else None,
                )
            except Exception as e:  # network, disk, corrupt cache: all fatal for this run
                raise EmbeddingError(f"could not load {self.model_name}: {e}") from e
            model.max_seq_length = self.max_seq_length
            dim = model.get_embedding_dimension()
            if not dim:
                raise EmbeddingError(f"{self.model_name} reports no embedding dimension")
            self._model, self._dim = model, int(dim)
            log.info("loaded %s (dim %d) in %.1fs", self.model_name, dim, time.perf_counter() - t0)
        return self._model

    @property
    def dim(self) -> int:
        self._load()
        assert self._dim is not None
        return self._dim

    def embed(self, texts: Sequence[str]) -> Vectors:
        if not texts:
            return np.zeros((0, self.dim), dtype=np.float32)
        model = self._load()
        prepared = [embedding_text(t) for t in texts]
        try:
            out = model.encode(
                prepared,
                batch_size=self.batch_size,
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
            )
        except Exception as e:
            raise EmbeddingError(f"encode failed: {e}") from e
        return check_vectors(np.asarray(out), len(texts), self.dim)
