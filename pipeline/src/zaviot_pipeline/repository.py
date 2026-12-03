"""The storage interface the stages depend on. `db.PostgresRepository` implements it with plain SQL against
the Prisma-owned schema (packages/db); tests use an in-memory fake."""

from __future__ import annotations

from collections.abc import Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from typing import Protocol

from zaviot_pipeline.ingest.models import Feed, FetchResult, Item
from zaviot_pipeline.ingest.prepare import SourceRow


@dataclass(frozen=True, slots=True)
class StoredArticles:
    inserted: list[tuple[str, Item]]  # (new article id, item)
    upgraded: int  # Google News rows whose URL was replaced by the outlet's own link
    skipped: int  # already stored (same URL, or same outlet + title in the last 72 h)


class Repository(Protocol):
    def transaction(self) -> AbstractContextManager[None]:
        """All writes inside commit together or not at all (one transaction per stage)."""
        ...

    # --- ingest
    def load_feeds(self) -> list[Feed]: ...

    def load_sources(self) -> list[SourceRow]: ...

    def create_sources(self, rows: Sequence[SourceRow]) -> None: ...

    def store_articles(self, items: Sequence[Item]) -> StoredArticles: ...

    def record_fetches(self, results: Sequence[FetchResult]) -> None: ...

    def set_image_urls(self, urls: dict[str, str]) -> None: ...
