"""Fetch feeds concurrently with httpx: per-request timeout, conditional GET, retry with jitter on transient
errors. A failing feed is recorded and skipped; it never fails the run."""

from __future__ import annotations

import asyncio
import logging
import random
from collections.abc import Sequence

import httpx

from zaviot_pipeline.ingest.models import Feed, FetchResult

log = logging.getLogger(__name__)

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_RETRY_STATUS = {429, 500, 502, 503, 504}
_MAX_BYTES = 8 * 1024 * 1024


async def fetch_one(
    client: httpx.AsyncClient, feed: Feed, *, retries: int = 2, backoff_s: float = 1.0
) -> FetchResult:
    headers = {"Accept": "application/rss+xml, application/xml, text/xml, */*"}
    origin = httpx.URL(feed.url)
    headers["Referer"] = f"{origin.scheme}://{origin.host}/"  # ynet's flash feed refuses requests without one
    if feed.etag:
        headers["If-None-Match"] = feed.etag
    if feed.last_modified:
        headers["If-Modified-Since"] = feed.last_modified
    error = "not attempted"
    status: int | None = None
    for attempt in range(retries + 1):
        if attempt:
            wait = backoff_s * (5 if status == 429 else 1) * attempt
            await asyncio.sleep(wait * (0.5 + random.random()))
        try:
            async with client.stream("GET", feed.url, headers=headers) as r:
                status = r.status_code
                if status == 304:
                    return FetchResult(feed, None, status, None, feed.etag, feed.last_modified)
                if status == 200:
                    body = bytearray()
                    async for chunk in r.aiter_bytes():  # decoded (gzip) bytes, capped while streaming
                        body += chunk
                        if len(body) > _MAX_BYTES:
                            return FetchResult(feed, None, status, f"body over {_MAX_BYTES} bytes")
                    return FetchResult(
                        feed, bytes(body), status, None, r.headers.get("etag"), r.headers.get("last-modified")
                    )
        except httpx.HTTPError as e:
            error, status = f"{type(e).__name__}: {e}"[:300], None
            continue
        error = f"HTTP {status}"
        if status not in _RETRY_STATUS:  # 403/404: retrying in the same minute won't help
            break
    log.warning("feed failed %s: %s", feed.url, error)
    return FetchResult(feed, None, status, error)


async def fetch_all(
    feeds: Sequence[Feed],
    *,
    timeout_s: float = 15.0,
    concurrency: int = 10,
    per_host: int = 2,
    retries: int = 2,
) -> list[FetchResult]:
    limits = httpx.Limits(max_connections=concurrency, max_keepalive_connections=concurrency)
    sem = asyncio.Semaphore(concurrency)
    # Google News answers 429 when its eight topic feeds arrive at once: cap requests per host.
    hosts = {httpx.URL(f.url).host: asyncio.Semaphore(per_host) for f in feeds}
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(timeout_s),
        limits=limits,
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT},
    ) as client:

        async def one(feed: Feed) -> FetchResult:
            async with hosts[httpx.URL(feed.url).host], sem:
                try:  # hard cap per feed, even against a server that drips bytes forever
                    async with asyncio.timeout(timeout_s * (retries + 2) + 30):
                        return await fetch_one(client, feed, retries=retries)
                except TimeoutError:
                    return FetchResult(feed, None, None, "timed out")

        return list(await asyncio.gather(*(one(f) for f in feeds)))
