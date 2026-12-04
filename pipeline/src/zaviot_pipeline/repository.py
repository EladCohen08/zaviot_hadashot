"""The storage interface the stages depend on. `db.PostgresRepository` implements it with plain SQL against
the Prisma-owned schema (packages/db); tests use an in-memory fake."""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from typing import Any, Protocol

import numpy as np
import numpy.typing as npt

from zaviot_pipeline.ingest.models import Feed, FetchResult, Item, Topic
from zaviot_pipeline.ingest.pages import PageInfo, PageTarget
from zaviot_pipeline.ingest.prepare import SourceRow
from zaviot_pipeline.ingest.syndication import LeadRow
from zaviot_pipeline.summarizer import StoryInput


@dataclass(frozen=True, slots=True)
class StoredArticles:
    inserted: list[tuple[str, Item]]  # (new article id, item)
    upgraded: int  # Google News rows whose URL was replaced by the outlet's own link
    skipped: int  # already stored (same URL, or same outlet + title in the last 72 h)


@dataclass(frozen=True, slots=True)
class ClusterArticle:
    """An embedded article of the grouping window. `at` = published_at, else ingested_at."""

    id: str
    title: str
    lead: str | None
    source_id: str
    at: dt.datetime
    topic: Topic | None
    story_id: str | None  # the story it is in now (None: never grouped)
    vector: npt.NDArray[np.float32]


@dataclass(frozen=True, slots=True)
class StoryWrite:
    """A story created or changed in this run. `id` is new for created stories."""

    id: str
    created: bool
    title: str
    topic: Topic | None
    last_activity_at: dt.datetime


@dataclass(frozen=True, slots=True)
class Membership:
    article_id: str
    story_id: str
    similarity: float | None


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

    # --- article pages (lead, image, paywall, syndicated copies)
    def articles_to_read(self, ingested_since: dt.datetime, limit: int) -> list[PageTarget]:
        """Articles with an outlet link whose page was never tried, ingested since then, newest first."""
        ...

    def save_pages(self, infos: dict[str, PageInfo]) -> None:
        """Store lead / image / paywall and mark each page tried."""
        ...

    def recent_leads(self, since: dt.datetime) -> list[LeadRow]: ...

    def mark_syndicated(self, copies: dict[str, str]) -> None:
        """copy article id -> original article id."""
        ...

    # --- embed
    def articles_to_embed(
        self, since: dt.datetime, ingested_since: dt.datetime, limit: int
    ) -> list[tuple[str, str]]:
        """(id, title) of articles with no embedding that grouping can still reach (published, else ingested,
        since `since`, or ingested since `ingested_since`), oldest first. Settled rows whose vector was pruned
        are never re-embedded."""
        ...

    def save_embeddings(self, ids: Sequence[str], vectors: npt.NDArray[np.float32], model: str) -> None: ...

    # --- cluster
    def articles_to_group(
        self, since: dt.datetime, unassigned_since: dt.datetime, limit: int, until: dt.datetime | None = None
    ) -> list[ClusterArticle]:
        """Embedded articles published (else ingested) since `since`, plus embedded articles without a story
        ingested since `unassigned_since`; none after `until` (a backfill replays the past); the newest
        `limit` of them, returned oldest first."""
        ...

    def save_clusters(self, stories: Sequence[StoryWrite], members: Sequence[Membership]) -> None:
        """Create/update stories, set each listed article's story (moving it if it was in another), refresh
        the counts of every story that gained or lost articles and decide which need a new summary."""
        ...

    # --- summarize
    def stories_to_summarize(self, active_since: dt.datetime, limit: int) -> list[StoryInput]:
        """Stale stories shown on the site (>= 2 outlets) active since the given time, biggest first."""
        ...

    def save_summaries(self, summaries: dict[str, dict[str, Any]]) -> None:
        """Store StorySummaryV1 JSON, use its neutral title as the story title, clear summary_stale."""
        ...

    # --- storage
    def prune(
        self,
        settled_at: dt.datetime,
        settled_ingested: dt.datetime,
        archive_before: dt.datetime | None,
        runs_before: dt.datetime,
    ) -> dict[str, int]:
        """Settled = published (else ingested) before `settled_at` and ingested before `settled_ingested`.
        Delete settled articles that are in no story or in a one-outlet story (and such stories once empty);
        clear embedding, lead and description of the other settled ones; delete articles and stories older
        than `archive_before`, and pipeline_run rows started before `runs_before`. One transaction."""
        ...

    # --- run bookkeeping
    def try_lock(self) -> bool:
        """Session-level advisory lock: False when another run holds it."""
        ...

    def unlock(self) -> None: ...

    def start_run(self, trigger: str, git_sha: str | None) -> str: ...

    def finish_run(self, run_id: str, status: str, counts: dict[str, int], error: str | None) -> None: ...
