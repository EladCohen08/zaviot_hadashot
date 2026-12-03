"""Value types for the ingest stage."""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from enum import StrEnum


class FeedType(StrEnum):
    RSS = "RSS"
    GOOGLE_NEWS = "GOOGLE_NEWS"


class ArticleKind(StrEnum):
    FLASH = "FLASH"
    ARTICLE = "ARTICLE"


class Topic(StrEnum):
    SECURITY = "SECURITY"
    POLITICS = "POLITICS"
    ECONOMY = "ECONOMY"
    TECH = "TECH"
    SPORTS = "SPORTS"
    HEALTH = "HEALTH"
    SOCIETY = "SOCIETY"
    WORLD = "WORLD"
    CRIME_LAW = "CRIME_LAW"
    GENERAL = "GENERAL"


@dataclass(frozen=True, slots=True)
class Feed:
    """A row of `source_feed`. `source_id` is None for aggregator feeds (Google News)."""

    id: str
    url: str
    type: FeedType
    kind: ArticleKind
    source_id: str | None
    etag: str | None = None
    last_modified: str | None = None


@dataclass(frozen=True, slots=True)
class FetchResult:
    feed: Feed
    body: bytes | None  # None: not modified (304) or failed
    status: int | None
    error: str | None = None
    etag: str | None = None
    last_modified: str | None = None

    @property
    def ok(self) -> bool:
        return self.error is None


@dataclass(frozen=True, slots=True)
class SourceRef:
    """Who published an aggregator item: the name and site Google News gives."""

    name: str
    domain: str | None


@dataclass(slots=True)
class Item:
    """One parsed, cleaned feed entry, ready to store."""

    url: str
    title: str
    description: str | None
    image_url: str | None
    published_at: dt.datetime | None
    kind: ArticleKind
    topic: Topic | None
    source_id: str | None  # known for outlet feeds; resolved later for aggregator items
    source_ref: SourceRef | None = None
    feed_id: str = ""
    extra: dict[str, str] = field(default_factory=dict[str, str])
