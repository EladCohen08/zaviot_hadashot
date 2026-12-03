"""Fetch feeds concurrently with httpx: per-request timeout, conditional GET, retry with jitter on transient
errors, Retry-After and a host-wide pause after a 429, and one time budget for the whole fetch. A failing feed
is recorded and skipped; it never fails the run."""

from __future__ import annotations

import asyncio
import email.utils
import logging
import random
import time
from collections.abc import Sequence

import httpx

from zaviot_pipeline.ingest.models import Feed, FetchResult

log = logging.getLogger(__name__)

USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_RETRY_STATUS = {429, 500, 502, 503, 504}
_MAX_BYTES = 8 * 1024 * 1024
_MAX_RETRY_AFTER_S = 30.0


def retry_after_s(value: str | None, *, now: float | None = None) -> float | None:
    """`Retry-After: 120` or an HTTP date -> seconds to wait (capped); None if absent or unreadable."""
    if not value:
        return None
    value = value.strip()
    if value.isdigit():
        return min(float(value), _MAX_RETRY_AFTER_S)
    try:
        when = email.utils.parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return None
    return max(0.0, min(when - (now if now is not None else time.time()), _MAX_RETRY_AFTER_S))


class HostPauses:
    """After a 429 from a host, every request to that host waits until the pause ends (not just the retry)."""

    def __init__(self) -> None:
        self._until: dict[str, float] = {}

    def pause(self, host: str, seconds: float) -> None:
        self._until[host] = max(self._until.get(host, 0.0), time.monotonic() + seconds)

    async def wait(self, host: str) -> None:
        delay = self._until.get(host, 0.0) - time.monotonic()
        if delay > 0:
            await asyncio.sleep(delay)


async def fetch_one(
    client: httpx.AsyncClient,
    feed: Feed,
    *,
    retries: int = 2,
    backoff_s: float = 1.0,
    pauses: HostPauses | None = None,
) -> FetchResult:
    headers = {
        "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.5",
        "Accept-Language": "he-IL,he;q=0.9,en;q=0.5",
    }
    origin = httpx.URL(feed.url)
    headers["Referer"] = f"{origin.scheme}://{origin.host}/"  # ynet's flash feed refuses requests without one
    if feed.etag:
        headers["If-None-Match"] = feed.etag
    if feed.last_modified:
        headers["If-Modified-Since"] = feed.last_modified
    pauses = pauses or HostPauses()
    error = "not attempted"
    status: int | None = None
    wait_hint: float | None = None
    for attempt in range(retries + 1):
        if attempt:
            if wait_hint is not None:  # the server said when: never earlier, a little jitter after
                await asyncio.sleep(wait_hint * (1 + 0.5 * random.random()))
            else:
                wait = backoff_s * (5 if status == 429 else 1) * attempt
                await asyncio.sleep(wait * (0.5 + random.random()))
        await pauses.wait(origin.host)
        wait_hint = None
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
                if status in (429, 503):
                    wait_hint = retry_after_s(r.headers.get("retry-after"))
                    if status == 429:
                        pauses.pause(origin.host, wait_hint if wait_hint is not None else 5 * backoff_s)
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
    budget_s: float | None = None,
) -> list[FetchResult]:
    """Fetch every feed. Feeds still waiting when `budget_s` runs out come back `skipped` (health kept)."""
    limits = httpx.Limits(max_connections=concurrency, max_keepalive_connections=concurrency)
    sem = asyncio.Semaphore(concurrency)
    # Google News answers 429 when its feeds arrive at once: cap requests per host.
    hosts = {httpx.URL(f.url).host: asyncio.Semaphore(per_host) for f in feeds}
    pauses = HostPauses()
    loop = asyncio.get_running_loop()
    deadline = loop.time() + budget_s if budget_s else None
    per_feed_cap = timeout_s * (retries + 2) + 30
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(timeout_s),
        limits=limits,
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT},
    ) as client:

        async def one(feed: Feed) -> FetchResult:
            async with hosts[httpx.URL(feed.url).host], sem:
                cap = per_feed_cap
                if deadline is not None:
                    cap = min(cap, deadline - loop.time())
                    if cap < 1:
                        return FetchResult(feed, None, None, "run budget spent", skipped=True)
                try:  # hard cap per feed, even against a server that drips bytes forever
                    async with asyncio.timeout(cap):
                        return await fetch_one(client, feed, retries=retries, pauses=pauses)
                except TimeoutError:
                    if cap < per_feed_cap:  # cut by the run budget, not the feed's fault
                        return FetchResult(feed, None, None, "run budget spent", skipped=True)
                    return FetchResult(feed, None, None, "timed out")

        return list(await asyncio.gather(*(one(f) for f in feeds)))
