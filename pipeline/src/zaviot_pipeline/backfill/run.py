"""Replay the past day by day, as the live pipeline would have run it.

Per Israel day D, oldest first:
1. pages to read: archive entries hinting at D (`archives.py`), minus pages already read and URLs already
   stored; read them (1 request a second per host) into the page cache. No database lock: the live cron runs.
2. the day's articles: cached pages whose own publish time falls in D -> `Item`s -> `prepare` (junk, batch
   dedupe, outlet suffix) -> drop ones the live pipeline already stored under another URL form.
3. with the pipeline's advisory lock (waiting while a cron run holds it; released after the day): store, page
   info and syndicated copies, embed, group with `run_cluster(now=end of D, replay=True)`, then settle and
   prune as a run at the end of D would: the database never holds more than ~4 days of full rows.

Stored rows keep `ingested_at = now()` until they are settled (published before the prune cutoff at the end of
the replayed day): the live runs' prune would otherwise clear the vectors the next replayed days still group
against. Settling sets `ingested_at = published_at`."""

from __future__ import annotations

import asyncio
import datetime as dt
import json
import logging
import re
import time
from collections import Counter, defaultdict
from collections.abc import Callable, Coroutine, Generator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import unquote, urlsplit

import numpy as np
import numpy.typing as npt

from zaviot_pipeline.backfill.archives import ARCHIVES, MODIFIED_SLACK_DAYS, Entry, day_bounds
from zaviot_pipeline.backfill.pagecache import CachedPage, PageCache
from zaviot_pipeline.backfill.pg import BackfillStore
from zaviot_pipeline.config import Settings
from zaviot_pipeline.embedder import Embedder
from zaviot_pipeline.ingest.models import ArticleKind, Item, Topic
from zaviot_pipeline.ingest.pages import BOT_WALL, PageInfo, PageTarget, fetch_pages
from zaviot_pipeline.ingest.prepare import SourceDirectory, prepare
from zaviot_pipeline.ingest.syndication import LeadRow, find_syndicated
from zaviot_pipeline.repository import Repository
from zaviot_pipeline.stages.cluster import run_cluster
from zaviot_pipeline.stages.ingest import SYNDICATION_WINDOW
from zaviot_pipeline.stages.prune import settled_cutoffs

log = logging.getLogger(__name__)

PageReader = Callable[[Sequence[PageTarget]], Coroutine[Any, Any, dict[str, PageInfo]]]
EPOCH = dt.datetime(1970, 1, 1, tzinfo=dt.UTC)


class SizeLimitError(RuntimeError):
    """The database grew past the limit: stop before Neon's hard 0.5 GB."""


async def polite_reader(targets: Sequence[PageTarget]) -> dict[str, PageInfo]:
    """The live page reader at one request a second per host, one at a time per host."""
    return await fetch_pages(
        targets,
        timeout_s=10.0,
        concurrency=24,
        per_host=1,
        budget_s=4 * 3600,
        host_interval_s=1.0,
        user_agents={a.domain: a.user_agent for a in ARCHIVES if a.user_agent},
    )


# --- items -----------------------------------------------------------------------------------------------
_TOPICS: tuple[tuple[re.Pattern[str], Topic], ...] = tuple(
    (re.compile(p, re.I), t)
    for p, t in (
        (r"(^|/)(sport|sports|nba|football|basketball|ספורט)(/|$|[-_])", Topic.SPORTS),
        (r"(^|/)(economy|money|business|finance|market|real-estate|כלכלה)(/|$|[-_])", Topic.ECONOMY),
        (r"(^|/)(tech|digital|technology|science|טכנולוגיה)(/|$|[-_])", Topic.TECH),
        (r"(^|/)(health|healthy|briut|בריאות)(/|$|[-_])", Topic.HEALTH),
        (r"(^|/)(politics|political|פוליטי)(/|$|[-_])", Topic.POLITICS),
        (r"(^|/)(world|world_news|international|abroad|עולם)(/|$|[-_])", Topic.WORLD),
        (r"(^|/)(military|security|ביטחון)(/|$|[-_])", Topic.SECURITY),
        (r"(^|/)(law|crime|criminal|פלילים)(/|$|[-_])", Topic.CRIME_LAW),
    )
)
_SPORT_SITES = ("one.co.il",)
_FLASH = re.compile(r"/breaking-news/")


def topic_of(url: str) -> Topic | None:
    """The section in the URL path when it names one plainly; else None (as the outlets' general feeds)."""
    parts = urlsplit(url)
    if (parts.hostname or "").endswith(_SPORT_SITES):
        return Topic.SPORTS
    path = unquote(parts.path)
    return next((t for rx, t in _TOPICS if rx.search(path)), None)


def kind_of(url: str) -> ArticleKind:
    """FLASH where the URL is a breaking-news flash (walla's /breaking-news/, what its flash feed carries)."""
    return ArticleKind.FLASH if _FLASH.search(urlsplit(url).path) else ArticleKind.ARTICLE


_TAIL = re.compile(r"\s+[|\-–—]\s+([^|\-–—]{2,40})$")


def strip_common_tails(items: Sequence[Item], *, min_share: float = 0.2, min_count: int = 3) -> None:
    """Drop a page-title tail an outlet puts on most of its pages (`... - JDN`, `... | כלכליסט`).

    og:title often carries one; feed titles don't. A tail that ends at least `min_share` of an outlet's
    titles in the batch is the site's, not the headline's."""
    tails: dict[str | None, Counter[str]] = defaultdict(Counter)
    totals: Counter[str | None] = Counter()
    for it in items:
        totals[it.source_id] += 1
        if m := _TAIL.search(it.title):
            tails[it.source_id][m.group(1).strip()] += 1
    common = {
        (src, tail)
        for src, c in tails.items()
        for tail, n in c.items()
        if n >= min_count and n >= min_share * totals[src]
    }
    for it in items:
        m = _TAIL.search(it.title)
        if m and (it.source_id, m.group(1).strip()) in common:
            it.title = it.title[: m.start()].rstrip()


def build_items(pages: Sequence[CachedPage], source_ids: dict[str, str]) -> list[Item]:
    items: list[Item] = []
    for p in pages:
        if not p.ok or not p.title or p.published_at is None or p.slug not in source_ids:
            continue
        items.append(
            Item(
                url=p.url,
                title=p.title,
                description=None,
                image_url=p.image_url,
                published_at=p.published_at,
                kind=kind_of(p.url),
                topic=topic_of(p.url),
                source_id=source_ids[p.slug],
            )
        )
    strip_common_tails(items)
    return items


# --- pages -----------------------------------------------------------------------------------------------
def entries_for_day(entries: Sequence[Entry], day: dt.date) -> list[Entry]:
    """Entries whose page may belong to `day`: a publish-time hint on that day, or an edit within a week
    after it."""
    slack = dt.timedelta(days=MODIFIED_SLACK_DAYS)
    return [e for e in entries if e.day == day or (e.hint == "modified" and day <= e.day <= day + slack)]


def read_pages(
    entries: Sequence[Entry], cache: PageCache, store: BackfillStore, reader: PageReader
) -> dict[str, int]:
    """Read the pages of `entries` not read before and not stored yet; cache what they give. Transient
    failures (429, 5xx, timeouts, connection errors, budget) are not cached and are tried once more."""
    todo = {e.url: e for e in entries}
    for url in cache.known(todo):
        del todo[url]
    for url in store.stored_urls(list(todo)):
        del todo[url]
    read = 0
    for attempt in range(2):
        if not todo:
            break
        if attempt:
            time.sleep(30)
        targets = [PageTarget(e.url, e.url, e.title or "", e.slug, e.at or EPOCH) for e in todo.values()]
        infos = asyncio.run(reader(targets))
        pages: list[CachedPage] = []
        for url, info in infos.items():
            if not info.ok and not (info.error or "").startswith(_PERMANENT):
                continue  # a timeout or a dropped connection: try again
            e = todo.pop(url)
            pages.append(
                CachedPage(
                    url=url,
                    slug=e.slug,
                    ok=info.ok,
                    title=info.title or e.title,
                    published_at=info.published_at or e.at,
                    lead=info.lead,
                    image_url=info.image_url,
                    paywalled=info.paywalled,
                    error=info.error,
                )
            )
        cache.put(pages)
        read += len(pages)
    return {"pages_read": read, "pages_unread": len(todo)}


_PERMANENT = ("HTTP ", BOT_WALL, "not an article page", "extract failed")


# --- the locked part -------------------------------------------------------------------------------------
# Live runs start every 15 min (each dispatches the next) and take the lock a minute or two after starting.
# The backfill writes (~1-2 min) only in the quiet gap: after a live run finished, before 11 min from its
# start.
SAFE_UNTIL = dt.timedelta(minutes=11)


def wait_for_live(store: BackfillStore, *, wait_s: float = 1200, poll_s: float = 15) -> bool:
    """Unless a live run started less than 11 min ago and has finished, wait (up to `wait_s`) for the next
    one to start and finish, so the backfill's short write never meets a live run's start. False when no
    run came in time (the lock is then taken anyway: a missed live run costs 15 min, a stuck backfill
    more)."""
    newest, running = store.last_live_run()
    if newest is None or (dt.datetime.now(dt.UTC) - newest < SAFE_UNTIL and not running):
        return True  # no live pipeline here, or it just ran
    deadline = time.monotonic() + wait_s
    while time.monotonic() < deadline:
        time.sleep(poll_s)
        latest, still = store.last_live_run()
        # done: the run going at the first look has finished, or a newer one started and finished
        if not still and latest is not None and (running or latest > newest):
            return True
    log.warning("no live run finished in %.0f s; taking the lock anyway", wait_s)
    return False


@contextmanager
def locked(repo: Repository, *, wait_s: float = 3600, poll_s: float = 15) -> Generator[None]:
    """The pipeline's advisory lock, waiting while a cron run holds it."""
    deadline = time.monotonic() + wait_s
    while not repo.try_lock():
        if time.monotonic() > deadline:
            raise TimeoutError(f"pipeline lock still held after {wait_s:.0f} s")
        time.sleep(poll_s)
    try:
        yield
    finally:
        repo.unlock()


def settle_and_prune(
    repo: Repository, store: BackfillStore, cache: PageCache, settings: Settings, now: dt.datetime
) -> dict[str, int]:
    """Settle the backfill's rows a run at `now` would see as settled, then prune with that run's cutoffs."""
    at, ingested = settled_cutoffs(settings, now)
    ids = cache.unsettled(before=at)
    with repo.transaction():
        store.settle(ids)
        counts = repo.prune(at, ingested, None, EPOCH)
    cache.mark_settled(ids)
    return {"settled": len(ids), **counts}


@dataclass(frozen=True, slots=True)
class DayPlan:
    """A day's articles, ready to write: everything slow (page reads, the model) happens before the lock."""

    end: dt.datetime
    pages: dict[str, CachedPage]  # url -> page
    items: list[Item]  # to store, oldest first
    vectors: dict[str, npt.NDArray[np.float32]]  # url -> title embedding
    counts: dict[str, int]


def plan_day(
    day: dt.date, repo: Repository, store: BackfillStore, cache: PageCache, embedder: Embedder
) -> DayPlan:
    """Items for the day and their title embeddings (the embed stage's input and model). No lock needed:
    `store_articles` skips a URL the live pipeline stores in between."""
    start, end = day_bounds(day)
    directory = SourceDirectory(repo.load_sources())
    source_ids = {r.slug: r.id for r in directory.rows if r.curated}
    pages = cache.published_between(start, end)
    items = build_items(pages, source_ids)
    prepared = prepare(items, directory, now=end, max_age_hours=48)
    known = store.stored_urls([it.url for it in prepared.items])
    fresh = [it for it in prepared.items if it.url not in known]
    dup = store.same_titles(fresh)
    fresh = [it for n, it in enumerate(fresh) if n not in dup]
    vectors = embedder.embed([it.title for it in fresh]) if fresh else []
    return DayPlan(
        end,
        {p.url: p for p in pages},
        fresh,
        {it.url: v for it, v in zip(fresh, vectors, strict=True)},
        {
            "pages_of_day": len(pages),
            "items": len(items),
            "prepared": len(prepared.items),
            "already_live": len(prepared.items) - len(fresh),
        },
    )


def write_day(
    plan: DayPlan, repo: Repository, store: BackfillStore, cache: PageCache, settings: Settings
) -> dict[str, int]:
    """Store (with vectors, page info and syndicated copies, one transaction), group and prune. Call with the
    lock held; only SQL and the grouping run here. Vectors are written for the day's new rows only: the
    embed stage at a past `now` would also re-embed every live row whose vector the prune cleared."""
    end = plan.end
    with repo.transaction():
        stored = repo.store_articles(plan.items)
        # recorded before the commit: a crash after it must not leave rows the backfill never settles
        cache.add_stored([(aid, it.published_at or end) for aid, it in stored.inserted])
        if stored.inserted:
            repo.save_embeddings(
                [aid for aid, _ in stored.inserted],
                np.stack([plan.vectors[it.url] for _, it in stored.inserted]),
                settings.embed_model,
            )
        leads = [
            LeadRow(aid, it.source_id or "", lead, it.published_at or end)
            for aid, it in stored.inserted
            if (lead := plan.pages[it.url].lead)
        ]
        copies = find_syndicated(leads, repo.recent_leads(end - SYNDICATION_WINDOW)) if leads else {}
        repo.save_pages(
            {
                aid: PageInfo(True, lead=p.lead, image_url=p.image_url, paywalled=p.paywalled)
                for aid, it in stored.inserted
                for p in (plan.pages[it.url],)
            }
        )
        repo.mark_syndicated(copies)
    grouped = run_cluster(repo, settings, now=end, replay=True)
    pruned = settle_and_prune(repo, store, cache, settings, end)
    return {
        **plan.counts,
        "inserted": len(stored.inserted),
        "syndicated": len(copies),
        "embedded": len(stored.inserted),
        **{f"cluster_{k}": v for k, v in grouped.items()},
        **pruned,
    }


# --- the whole run ---------------------------------------------------------------------------------------
@dataclass
class Backfill:
    """`connect` opens a fresh (repository, store) pair: a long page read leaves a pooled or suspended
    connection dead, so each day's database work gets its own."""

    connect: Callable[[], Any]  # -> context manager yielding (Repository, BackfillStore)
    cache: PageCache
    embedder: Embedder
    settings: Settings
    reader: PageReader = polite_reader
    max_db_bytes: int = 250 * 1024 * 1024
    lock_wait_s: float = 3600
    lock_poll_s: float = 15
    live_wait_s: float = 1200
    log_day: Callable[[dt.date, dict[str, int]], None] = field(default=lambda d, c: None)

    def _hold(self, store: BackfillStore) -> int:
        """Keep the backfill's unsettled rows out of the live prune (it settles rows ingested > 48 h ago):
        a run that takes long, or resumes days after a stop, would otherwise lose their vectors."""
        ids = self.cache.unsettled()
        store.touch(ids)
        return len(ids)

    def _turn(self, repo: Repository, store: BackfillStore) -> Any:
        """The lock for one short write, after letting a due live run go first."""
        wait_for_live(store, wait_s=self.live_wait_s, poll_s=self.lock_poll_s)
        return locked(repo, wait_s=self.lock_wait_s, poll_s=self.lock_poll_s)

    def day(self, day: dt.date, entries: Sequence[Entry]) -> dict[str, int]:
        t0 = time.perf_counter()
        with self.connect() as (repo, store):
            pages = read_pages(entries_for_day(entries, day), self.cache, store, self.reader)
            t1 = time.perf_counter()
            plan = plan_day(day, repo, store, self.cache, self.embedder)
        t2 = time.perf_counter()
        with self.connect() as (repo, store):
            with self._turn(repo, store):
                t3 = time.perf_counter()
                self._hold(store)
                counts = {**pages, **write_day(plan, repo, store, self.cache, self.settings)}
                t4 = time.perf_counter()
            counts["db_bytes"] = store.size_bytes()
        return counts | {
            "read_s": int(t1 - t0),
            "embed_s": int(t2 - t1),
            "wait_s": int(t3 - t2),
            "locked_s": int(t4 - t3),
        }

    def run(
        self,
        first: dt.date,
        last: dt.date,
        entries: Sequence[Entry],
        now: dt.datetime,
        *,
        catch_up: bool = True,
    ) -> None:
        """`catch_up=False` (a partial run): stop after the last day and keep its rows unsettled, so a later
        run carries on grouping against them."""
        done = self.cache.done_days()
        day = first
        while day <= last:
            if day.isoformat() in done:
                log.info("day %s already done", day)
            else:
                counts = self.day(day, entries)
                self.cache.mark_done(day, json.dumps(counts))
                self.log_day(day, counts)
                log.info("day %s %s", day, counts)
                self._check_size(counts["db_bytes"], day.isoformat())
            day += dt.timedelta(days=1)
        if catch_up:
            self.catch_up(day, now)

    def _check_size(self, size: int, when: str) -> None:
        if size > self.max_db_bytes:
            raise SizeLimitError(f"database is {size / 2**20:.0f} MB after {when}")

    def catch_up(self, after: dt.date, now: dt.datetime) -> None:
        """Replay every 24 h from the end of the last day up to now, so the backfill joins the live stories;
        then settle the rest (the live runs prune it from here on)."""
        t = day_bounds(after)[1]
        while t < now:
            with self.connect() as (repo, store):
                with self._turn(repo, store):
                    self._hold(store)
                    grouped = run_cluster(repo, self.settings, now=t, replay=True)
                    pruned = settle_and_prune(repo, store, self.cache, self.settings, t)
                size = store.size_bytes()
            log.info("replay %s %s %s %d MB", t.isoformat(), grouped, pruned, size // 2**20)
            self._check_size(size, f"the replay at {t.isoformat()}")
            t += dt.timedelta(days=1)
        with self.connect() as (repo, store):
            with self._turn(repo, store):
                ids = self.cache.unsettled()
                with repo.transaction():
                    store.settle(ids)
                self.cache.mark_settled(ids)
            log.info("settled the last %d rows; database %d MB", len(ids), store.size_bytes() // 2**20)
