"""Stage 1: fetch every enabled feed, parse, clean, dedupe, store new articles (one transaction)."""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
from collections.abc import Callable, Coroutine, Sequence
from dataclasses import replace
from typing import Any

from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.fetch import fetch_all
from zaviot_pipeline.ingest.images import find_images
from zaviot_pipeline.ingest.models import STALE_AFTER, Feed, FeedParseError, FetchResult, Item
from zaviot_pipeline.ingest.parse import parse_body
from zaviot_pipeline.ingest.prepare import SourceDirectory, prepare
from zaviot_pipeline.ingest.urls import is_google_news
from zaviot_pipeline.repository import Repository

log = logging.getLogger(__name__)

Fetcher = Callable[[Sequence[Feed]], Coroutine[Any, Any, list[FetchResult]]]
ImageFinder = Callable[[Sequence[tuple[str, str]]], Coroutine[Any, Any, dict[str, str]]]

IMAGE_CAP_PER_RUN = 60


def is_healthy(feed: Feed, now: dt.datetime) -> bool:
    if feed.consecutive_failures >= 2:  # one blip is tolerated
        return False
    return feed.last_item_at is None or feed.last_item_at >= now - STALE_AFTER


def select_feeds(feeds: Sequence[Feed], now: dt.datetime) -> tuple[list[Feed], list[Feed]]:
    """(to fetch, on standby). An outlet's fallback feeds (priority >= 100, e.g. its Google News `site:`
    search) run only while none of its other enabled feeds is healthy."""
    covered = {f.source_id for f in feeds if not f.is_fallback and f.source_id and is_healthy(f, now)}
    run = [f for f in feeds if not (f.is_fallback and f.source_id in covered)]
    standby = [f for f in feeds if f.is_fallback and f.source_id in covered]
    return run, standby


def feed_problems(
    results: Sequence[FetchResult], now: dt.datetime, dead_after: dt.timedelta
) -> tuple[list[FetchResult], list[FetchResult]]:
    """(dead, stale): failing now with no success for `dead_after` (counted from the feed's creation if it
    never worked); answering but with nothing new for a day."""

    def failing_since(f: Feed) -> dt.datetime | None:
        return f.last_ok_at or f.created_at

    dead = [
        r
        for r in results
        if not r.ok
        and not r.skipped
        and ((since := failing_since(r.feed)) is None or since < now - dead_after)
    ]
    stale = [
        r
        for r in results
        if r.ok
        and r.item_count is not None
        and r.newest_item_at is not None
        and r.newest_item_at < now - STALE_AFTER
    ]
    return dead, stale


def run_ingest(
    repo: Repository,
    settings: Settings,
    *,
    now: dt.datetime | None = None,
    fetcher: Fetcher | None = None,
    image_finder: ImageFinder | None = None,
) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    feeds, standby = select_feeds(repo.load_feeds(), now)

    async def default_fetch(fs: Sequence[Feed]) -> list[FetchResult]:
        return await fetch_all(
            fs,
            timeout_s=settings.fetch_timeout_s,
            concurrency=settings.fetch_concurrency,
            retries=settings.fetch_retries,
            budget_s=settings.fetch_budget_s,
        )

    results = asyncio.run((fetcher or default_fetch)(feeds))

    items: list[Item] = []
    checked: list[FetchResult] = []
    for r in results:
        if r.body is not None:
            try:
                parsed = parse_body(r.feed, r.body)
                items += parsed
                dates = [it.published_at for it in parsed if it.published_at is not None]
                r = replace(r, item_count=len(parsed), newest_item_at=max(dates, default=None))
            except FeedParseError as e:
                r = replace(r, error=str(e))
            except Exception as e:  # one malformed feed must never stop the others
                log.exception("parsing %s failed", r.feed.url)
                r = replace(r, error=f"parse crashed: {type(e).__name__}: {e}"[:300])
        checked.append(r)

    directory = SourceDirectory(repo.load_sources())
    prepared = prepare(items, directory, now=now, max_age_hours=settings.max_article_age_hours)
    with repo.transaction():
        repo.create_sources(directory.created)
        stored = repo.store_articles(prepared.items)
        repo.record_fetches(checked)

    targets = [
        (aid, it.url) for aid, it in stored.inserted if not it.image_url and not is_google_news(it.url)
    ][:IMAGE_CAP_PER_RUN]
    images: dict[str, str] = {}
    if targets:
        images = asyncio.run((image_finder or find_images)(targets))
        with repo.transaction():
            repo.set_image_urls(images)

    failed = [r for r in checked if not r.ok and not r.skipped]
    for r in failed:
        log.warning("feed %s failed: %s", r.feed.url, r.error)
    dead, stale = feed_problems(checked, now, dt.timedelta(hours=settings.feed_dead_after_hours))
    for r in dead:
        since = r.feed.last_ok_at.isoformat(timespec="minutes") if r.feed.last_ok_at else "never"
        log.warning("DEAD FEED (no success since %s) %s: %s", since, r.feed.url, r.error)
    for r in stale:
        log.warning("STALE FEED (newest item %s) %s", r.newest_item_at, r.feed.url)
    counts = {
        "feeds": len(feeds),
        "feeds_standby": len(standby),
        "feeds_failed": len(failed),
        "feeds_skipped": sum(r.skipped for r in checked),
        "feeds_dead": len(dead),
        "feeds_stale": len(stale),
        "items_parsed": len(items),
        "inserted": len(stored.inserted),
        "upgraded_google_links": stored.upgraded,
        "already_stored": stored.skipped,
        "sources_created": len(directory.created),
        "images_found": len(images),
        **{f"dropped_{k}": v for k, v in prepared.dropped.items()},
    }
    log.info("ingest %s", counts)
    return counts
