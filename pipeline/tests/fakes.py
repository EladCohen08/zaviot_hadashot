"""Test doubles for the pipeline's protocols."""

from __future__ import annotations

import copy
import hashlib
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from typing import Any

import numpy as np

from zaviot_pipeline.embedder import EmbeddingError, Vectors, check_vectors
from zaviot_pipeline.ingest.models import Feed, FetchResult, Item
from zaviot_pipeline.ingest.prepare import SourceRow, new_id
from zaviot_pipeline.ingest.urls import is_google_news
from zaviot_pipeline.repository import StoredArticles
from zaviot_pipeline.text import embedding_text, title_key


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


class FakeRepository:
    """In-memory `Repository` with the same dedupe rules as the SQL one. `fail_on` raises inside a stage."""

    def __init__(self, feeds: list[Feed] | None = None, sources: list[SourceRow] | None = None) -> None:
        self.feeds = feeds or []
        self.sources = list(sources or [])
        self.articles: dict[str, dict[str, Any]] = {}
        self.fetches: list[FetchResult] = []
        self.transactions = 0
        self.fail_on: str | None = None

    @contextmanager
    def transaction(self) -> Generator[None]:
        snapshot = copy.deepcopy((self.sources, self.articles, self.fetches))
        try:
            yield
        except BaseException:
            self.sources, self.articles, self.fetches = snapshot
            raise
        self.transactions += 1

    def _maybe_fail(self, name: str) -> None:
        if self.fail_on == name:
            raise RuntimeError(f"injected failure in {name}")

    def load_feeds(self) -> list[Feed]:
        return list(self.feeds)

    def load_sources(self) -> list[SourceRow]:
        return list(self.sources)

    def create_sources(self, rows: Sequence[SourceRow]) -> None:
        self.sources += rows

    def store_articles(self, items: Sequence[Item]) -> StoredArticles:
        self._maybe_fail("store_articles")
        inserted: list[tuple[str, Item]] = []
        upgraded = 0
        urls = {a["url"] for a in self.articles.values()}
        for it in items:
            key = (it.source_id, title_key(it.title))
            same = [a for a in self.articles.values() if (a["source_id"], a["title_norm"]) == key]
            if it.url in urls:
                continue
            if same:
                if is_google_news(same[0]["url"]) and not is_google_news(it.url):
                    same[0]["url"] = it.url
                    urls.add(it.url)
                    upgraded += 1
                continue
            aid = new_id()
            self.articles[aid] = {
                "id": aid,
                "url": it.url,
                "title": it.title,
                "title_norm": key[1],
                "source_id": it.source_id,
                "image_url": it.image_url,
                "kind": it.kind,
                "published_at": it.published_at,
            }
            urls.add(it.url)
            inserted.append((aid, it))
        return StoredArticles(inserted, upgraded, len(items) - len(inserted) - upgraded)

    def record_fetches(self, results: Sequence[FetchResult]) -> None:
        self.fetches += results

    def set_image_urls(self, urls: dict[str, str]) -> None:
        for aid, u in urls.items():
            if self.articles[aid]["image_url"] is None:
                self.articles[aid]["image_url"] = u
