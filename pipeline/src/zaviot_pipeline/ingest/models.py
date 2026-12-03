"""Value types for the ingest stage."""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass, field
from enum import StrEnum


class FeedType(StrEnum):
    RSS = "RSS"  # RSS or Atom
    GOOGLE_NEWS = "GOOGLE_NEWS"  # news.google.com RSS: topic feeds (no source) or one outlet's `site:` search
    SITEMAP = "SITEMAP"  # a Google News sitemap (<news:news> entries: title + publication date)


# Feeds at or above this priority that belong to an outlet are fallbacks: fetched only while the outlet has no
# healthy feed below it (stage `select_feeds`).
FALLBACK_PRIORITY = 100
# A feed whose newest item is older than this is "stale" (answers 200 but stopped updating) and no longer
# counts as covering its outlet, so the outlet's fallback feed is used.
STALE_AFTER = dt.timedelta(hours=24)


class FeedParseError(ValueError):
    """The body is not a feed (an HTML block page, a truncated download, a sitemap index)."""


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
    """A row of `source_feed`. `source_id` is None for aggregator feeds (Google News topics)."""

    id: str
    url: str
    type: FeedType
    kind: ArticleKind
    source_id: str | None
    etag: str | None = None
    last_modified: str | None = None
    priority: int = 0
    last_ok_at: dt.datetime | None = None
    consecutive_failures: int = 0
    last_item_at: dt.datetime | None = None  # newest item date the feed carried when last read
    created_at: dt.datetime | None = None

    @property
    def is_fallback(self) -> bool:
        return self.source_id is not None and self.priority >= FALLBACK_PRIORITY


@dataclass(frozen=True, slots=True)
class FetchResult:
    feed: Feed
    body: bytes | None  # None: not modified (304), failed or skipped
    status: int | None
    error: str | None = None
    etag: str | None = None
    last_modified: str | None = None
    skipped: bool = False  # not attempted (run budget spent): feed health is left as it was
    item_count: int | None = None  # entries parsed from the body (set by the stage)
    newest_item_at: dt.datetime | None = None

    @property
    def ok(self) -> bool:
        return self.error is None and not self.skipped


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
