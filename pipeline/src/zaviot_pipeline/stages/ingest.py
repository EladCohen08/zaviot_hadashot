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
from zaviot_pipeline.ingest.models import Feed, FetchResult, Item
from zaviot_pipeline.ingest.parse import FeedParseError, parse_feed
from zaviot_pipeline.ingest.prepare import SourceDirectory, prepare
from zaviot_pipeline.ingest.urls import is_google_news
from zaviot_pipeline.repository import Repository

log = logging.getLogger(__name__)

Fetcher = Callable[[Sequence[Feed]], Coroutine[Any, Any, list[FetchResult]]]
ImageFinder = Callable[[Sequence[tuple[str, str]]], Coroutine[Any, Any, dict[str, str]]]

IMAGE_CAP_PER_RUN = 60


def run_ingest(
    repo: Repository,
    settings: Settings,
    *,
    now: dt.datetime | None = None,
    fetcher: Fetcher | None = None,
    image_finder: ImageFinder | None = None,
) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    feeds = repo.load_feeds()

    async def default_fetch(fs: Sequence[Feed]) -> list[FetchResult]:
        return await fetch_all(
            fs,
            timeout_s=settings.fetch_timeout_s,
            concurrency=settings.fetch_concurrency,
            retries=settings.fetch_retries,
        )

    results = asyncio.run((fetcher or default_fetch)(feeds))

    items: list[Item] = []
    checked: list[FetchResult] = []
    for r in results:
        if r.body is not None:
            try:
                items += parse_feed(r.feed, r.body)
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

    failed = [r for r in checked if not r.ok]
    for r in failed:
        log.warning("feed %s failed: %s", r.feed.url, r.error)
    counts = {
        "feeds": len(feeds),
        "feeds_failed": len(failed),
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
