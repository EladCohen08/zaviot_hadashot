"""The backfill: archive parsing, page meta, and a replay of two days on fakes."""

from __future__ import annotations

import datetime as dt
import functools
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from tests.fakes import FakeEmbedder, FakeRepository
from tests.test_stages import cos_model
from zaviot_pipeline.backfill import run as bf_run
from zaviot_pipeline.backfill.archives import (
    Archive,
    Entry,
    archive_entries,
    day_bounds,
    parse_urlset,
)
from zaviot_pipeline.backfill.pagecache import PageCache
from zaviot_pipeline.backfill.run import (
    Backfill,
    SizeLimitError,
    entries_for_day,
    kind_of,
    strip_common_tails,
    topic_of,
)
from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.models import ArticleKind, Item, Topic
from zaviot_pipeline.ingest.pages import ISRAEL, PageInfo, PageTarget, page_meta, parse_published
from zaviot_pipeline.ingest.prepare import SourceRow
from zaviot_pipeline.stages.cluster import run_cluster

UTC = dt.UTC


# --- page meta -------------------------------------------------------------------------------------------
def test_page_meta_reads_og_title_and_publish_time_with_zone() -> None:
    html = """<html><head>
      <meta property="og:title" content="שריפה גדולה בחיפה | ynet">
      <meta content="2026-10-05T09:30:00+03:00" property="article:published_time"/>
    </head><body></body></html>"""
    title, at = page_meta(html)
    assert title == "שריפה גדולה בחיפה | ynet"
    assert at == dt.datetime(2026, 10, 5, 6, 30, tzinfo=UTC)


def test_page_meta_falls_back_to_json_ld_and_reads_naive_times_as_israel_time() -> None:
    html = '<head><script type="application/ld+json">{"datePublished": "2026-12-01T10:00:00"}</script></head>'
    assert page_meta(html) == (None, dt.datetime(2026, 12, 1, 8, 0, tzinfo=UTC))  # IST = UTC+2
    assert parse_published("2026-07-01T10:00:00") == dt.datetime(2026, 7, 1, 7, 0, tzinfo=UTC)  # IDT
    assert parse_published("2026-10-05") is None  # a day alone can't place an article
    assert parse_published("garbage") is None


# --- archives --------------------------------------------------------------------------------------------
URLSET = b"""<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
<url><loc>https://www.mako.co.il/news-military/2026_q4/Article-1.htm</loc>
  <lastmod>2026-10-05T23:30:00+03:00</lastmod>
  <image:image><image:loc>https://img/1.jpg</image:loc><image:title>Title one</image:title></image:image>
</url>
<url><loc>https://www.mako.co.il/tv-show/Article-2.htm</loc><lastmod>2026-10-05T10:00:00+03:00</lastmod></url>
<url><loc>https://icar.co.il/x</loc><lastmod>2026-10-05T10:00:00+03:00</lastmod></url>
<url><loc>https://www.mako.co.il/news-israel/Article-3.htm</loc></url>
</urlset>"""


def test_parse_urlset_keeps_the_outlets_news_paths_with_an_israel_day_hint() -> None:
    a = Archive("n12", "mako.co.il", "x/{n}", path_prefixes=("/news-",))
    [e] = parse_urlset(URLSET, a)
    assert e.url == "https://www.mako.co.il/news-military/2026_q4/Article-1.htm"
    assert e.day == dt.date(2026, 10, 5)  # 23:30 Israel time, not the UTC day
    assert e.at == dt.datetime(2026, 10, 5, 20, 30, tzinfo=UTC)
    assert e.title == "Title one"


def test_a_modified_lastmod_is_a_hint_without_a_time_and_url_dates_win() -> None:
    body = b"""<urlset><url><loc>https://www.haaretz.co.il/news/2026-10-07/ty-article/1</loc>
      <lastmod>2026-11-20T10:00:00+02:00</lastmod></url></urlset>"""
    [e] = parse_urlset(body, Archive("haaretz", "haaretz.co.il", "x", hint="modified", url_date=True))
    assert (e.day, e.hint, e.at) == (dt.date(2026, 10, 7), "published", None)
    [m] = parse_urlset(body, Archive("haaretz", "haaretz.co.il", "x", hint="modified"))
    assert (m.day, m.hint, m.at) == (dt.date(2026, 11, 20), "modified", None)


def _file(*days: str) -> bytes:
    rows = "".join(
        f"<url><loc>https://k.co.il/{d}-{i}</loc><lastmod>{d}T12:00:00+02:00</lastmod></url>"
        for i, d in enumerate(days)
    )
    return f"<urlset>{rows}</urlset>".encode()


def test_numbered_archives_find_the_newest_file_and_stop_once_past_the_first_day() -> None:
    files = {
        "f/9": _file("2026-09-01", "2026-09-30"),
        "f/10": _file("2026-09-30", "2026-10-04", "2026-10-05"),
        "f/11": _file("2026-10-06", "2026-10-07"),
        "f/12": _file("2026-10-08", "2026-12-03"),  # newer than the measured newest
    }
    asked: list[str] = []

    def get(url: str, user_agent: str | None = None) -> bytes | None:
        asked.append(url)
        return files.get(url)

    es = archive_entries(Archive("kikar", "k.co.il", "f/{n}", newest=11), get, dt.date(2026, 10, 5),
                         dt.date(2026, 10, 7))  # fmt: skip
    assert sorted(e.day.isoformat() for e in es) == ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"]
    assert "f/9" not in asked  # file 10 already reaches back past Oct 5


def test_a_day_reads_entries_hinting_at_it_and_edits_within_a_week_after() -> None:
    d = dt.date(2026, 10, 5)

    def e(day: dt.date, hint: str) -> Entry:
        return Entry("ynet", f"https://y/{day}-{hint}", day, None, hint)  # type: ignore[arg-type]

    es = [
        e(d, "published"),
        e(d + dt.timedelta(days=1), "published"),
        e(d + dt.timedelta(days=6), "modified"),
    ]
    es.append(e(d + dt.timedelta(days=9), "modified"))
    assert [x.url for x in entries_for_day(es, d)] == [es[0].url, es[2].url]


# --- items -----------------------------------------------------------------------------------------------
def test_topic_and_kind_come_from_the_url_only_when_plain() -> None:
    assert topic_of("https://www.ynet.co.il/sport/worldsoccer/article/x") is Topic.SPORTS
    assert topic_of("https://www.one.co.il/Article/540431.html") is Topic.SPORTS
    assert topic_of("https://www.calcalist.co.il/real-estate/article/x") is Topic.ECONOMY
    assert topic_of("https://www.ynet.co.il/news/article/x") is None
    assert kind_of("https://www.walla.co.il/news/breaking-news/383964450") is ArticleKind.FLASH
    assert kind_of("https://www.walla.co.il/news/politics/383964450") is ArticleKind.ARTICLE


def _item(title: str, src: str = "jdn") -> Item:
    return Item("https://x/" + title, title, None, None, None, ArticleKind.ARTICLE, None, src)


def test_a_tail_most_of_an_outlets_titles_share_is_stripped() -> None:
    items = [_item(f"כותרת מספר {i} - JDN") for i in range(5)] + [_item("כהן - לוי - ראיון")]
    strip_common_tails(items)
    assert [it.title for it in items[:2]] == ["כותרת מספר 0", "כותרת מספר 1"]
    assert items[-1].title == "כהן - לוי - ראיון"  # a one-off tail is part of the headline


# --- a replay on fakes -----------------------------------------------------------------------------------
SOURCES = [
    SourceRow("s-ynet", "ynet", "ynet", "ynet.co.il", curated=True),
    SourceRow("s-walla", "walla", "Walla", "walla.co.il", curated=True),
]
D1, D2 = dt.date(2026, 10, 5), dt.date(2026, 10, 6)


def _at(day: dt.date, hour: int) -> dt.datetime:
    return day_bounds(day)[0] + dt.timedelta(hours=hour)


# (outlet, path, title, publish time): a fire story on both outlets over two days, and one-outlet stories
PAGES = [
    ("ynet", "fire-1", "fire: blaze near Haifa", _at(D1, 9)),
    ("walla", "fire-2", "fire: Haifa blaze spreads", _at(D1, 11)),
    ("ynet", "cake-1", "cake: best recipes", _at(D1, 13)),
    ("walla", "fire-3", "fire: Haifa blaze is out", _at(D2, 8)),
    ("walla", "vote-1", "vote: council election", _at(D2, 15)),
]


class FakeStore:
    def __init__(self, repo: FakeRepository, size: int = 0) -> None:
        self.repo, self.size = repo, size
        self.live: tuple[dt.datetime | None, bool] = (dt.datetime.now(UTC), False)  # a live run just ended

    def stored_urls(self, urls: Sequence[str]) -> set[str]:
        return {a["url"] for a in self.repo.articles.values()} & set(urls)

    def same_titles(self, items: Sequence[Item]) -> set[int]:
        return set()

    def settle(self, ids: Sequence[str]) -> None:
        for i in ids:
            if (a := self.repo.articles.get(i)) is not None:
                a["ingested_at"] = a["published_at"]

    def touch(self, ids: Sequence[str]) -> None:
        for i in ids:
            if (a := self.repo.articles.get(i)) is not None:
                a["ingested_at"] = self.repo.now

    def last_live_run(self) -> tuple[dt.datetime | None, bool]:
        return self.live

    def size_bytes(self) -> int:
        return self.size


@pytest.fixture
def world(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache]:
    monkeypatch.setattr(bf_run, "run_cluster", functools.partial(run_cluster, model=cos_model()))
    monkeypatch.setattr(bf_run.time, "sleep", lambda s: None)
    repo = FakeRepository(sources=SOURCES)
    repo.now = dt.datetime(2026, 12, 4, tzinfo=UTC)
    entries = [
        Entry(slug, f"https://www.{slug}.co.il/{path}", at.astimezone(ISRAEL).date(), at, "published")
        for slug, path, _, at in PAGES
    ]
    return repo, FakeStore(repo), entries, [], PageCache(tmp_path / "state.sqlite")


def _backfill(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> Backfill:
    repo, store, _, reads, cache = world
    by_url = {f"https://www.{slug}.co.il/{path}": (title, at) for slug, path, title, at in PAGES}

    async def reader(targets: Sequence[PageTarget]) -> dict[str, PageInfo]:
        reads.append([t.url for t in targets])
        return {
            t.article_id: PageInfo(
                True,
                lead="lead " + by_url[t.url][0],
                title=by_url[t.url][0] + " - ynet" if "ynet" in t.url else by_url[t.url][0],
                published_at=by_url[t.url][1],
            )
            for t in targets
        }

    @contextmanager
    def connect() -> Generator[tuple[FakeRepository, FakeStore]]:
        yield repo, store

    return Backfill(connect, cache, FakeEmbedder(), Settings(window_hours=72), reader=reader)


def test_two_days_replay_into_one_multi_outlet_story_then_settle_and_prune(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> None:
    repo, _, entries, reads, cache = world
    bf = _backfill(world)

    c1 = bf.day(D1, entries)
    assert (c1["pages_read"], c1["inserted"], c1["embedded"]) == (3, 3, 3)
    assert not repo.locked  # released between days so the cron keeps running
    # not settled yet: a live run's prune (ingested more than 48 h ago) must not touch the rows D2 groups with
    assert all(a["ingested_at"] == repo.now for a in repo.articles.values())

    bf.day(D2, entries)
    fire = {a["story_id"] for a in repo.articles.values() if a["title"].startswith("fire")}
    assert len(fire) == 1  # D2's article joined the story D1 started
    story = repo.stories[fire.pop()]
    assert (story["source_count"], story["article_count"]) == (2, 3)

    bf.catch_up(D2 + dt.timedelta(days=1), now=dt.datetime(2026, 10, 12, tzinfo=UTC))
    titles = sorted(a["title"] for a in repo.articles.values())
    assert titles == ["fire: Haifa blaze is out", "fire: Haifa blaze spreads", "fire: blaze near Haifa"]
    assert all(
        a["ingested_at"] == a["published_at"] and a["embedding"] is None for a in repo.articles.values()
    )
    assert cache.unsettled() == []
    assert len(reads) == 2  # each page was read once


def test_a_rerun_skips_finished_days_and_never_rereads_a_page(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> None:
    repo, _, entries, reads, _ = world
    _backfill(world).run(D1, D2, entries, now=_at(D2 + dt.timedelta(days=1), 0))
    n = len(repo.articles)
    _backfill(world).run(D1, D2, entries, now=_at(D2 + dt.timedelta(days=1), 0))
    assert len(repo.articles) == n
    assert len(reads) == 2


def test_the_run_stops_when_the_database_passes_the_limit(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> None:
    _, store, entries, _, cache = world
    store.size = 300 * 2**20
    with pytest.raises(SizeLimitError):
        _backfill(world).run(D1, D2, entries, now=_at(D2, 0))
    assert list(cache.done_days()) == ["2026-10-05"]  # the day it measured stays done


def test_the_backfill_waits_for_the_cron_runs_lock(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    repo, _, entries, _, _ = world
    repo.locked = True  # a cron run is going
    polls: list[float] = []

    def sleep(s: float) -> None:
        polls.append(s)
        repo.locked = False  # ...and finishes

    monkeypatch.setattr(bf_run.time, "sleep", sleep)
    bf = _backfill(world)
    assert bf.day(D1, entries)["inserted"] == 3
    assert polls == [bf.lock_poll_s]


def test_a_stray_old_entry_or_an_empty_newest_file_does_not_end_the_walk() -> None:
    files = {
        "f/3": b"<urlset></urlset>",  # the newest file, just started
        "f/2": _file("2026-09-27", *["2026-11-10"] * 9),  # new articles, one old one edited lately
        "f/1": _file(*["2026-10-06"] * 5),
    }

    def get(url: str, user_agent: str | None = None) -> bytes | None:
        return files.get(url)

    es = archive_entries(Archive("hidabroot", "k.co.il", "f/{n}", newest=3), get, dt.date(2026, 10, 5),
                         dt.date(2026, 11, 30))  # fmt: skip
    assert {e.day for e in es} == {dt.date(2026, 10, 6), dt.date(2026, 11, 10)}


def test_a_replayed_day_never_re_embeds_live_rows_the_prune_slimmed(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> None:
    repo, _, entries, _, _ = world
    live = Item("https://www.ynet.co.il/live", "fire: live", None, None, repo.now, ArticleKind.ARTICLE, None,
                "s-ynet")  # fmt: skip
    [(aid, _)] = repo.store_articles([live]).inserted  # settled live row: no vector, ingested "now"
    _backfill(world).day(D1, entries)
    assert repo.articles[aid]["embedding"] is None


def test_timeouts_are_retried_not_cached_as_failed(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> None:
    _, store, entries, _, cache = world
    calls: list[int] = []

    async def flaky(targets: Sequence[PageTarget]) -> dict[str, PageInfo]:
        calls.append(len(targets))
        if len(calls) == 1:
            return {t.article_id: PageInfo(False, error="ReadTimeout") for t in targets}
        return {t.article_id: PageInfo(False, error="HTTP 404") for t in targets}

    day_entries = entries_for_day(entries, D1)
    counts = bf_run.read_pages(day_entries, cache, store, flaky)
    assert calls == [3, 3]  # the timed-out pages were read again
    assert counts == {"pages_read": 3, "pages_unread": 0}
    assert cache.known(e.url for e in day_entries) == {e.url for e in day_entries}


def test_a_failing_probe_for_a_newer_file_is_not_an_error() -> None:
    from zaviot_pipeline.backfill.archives import SitemapError

    def get(url: str, user_agent: str | None = None) -> bytes | None:
        if url == "f/2":
            raise SitemapError("503 x3")  # i24news: a file that doesn't exist yet answers 503
        return _file("2026-10-06") if url == "f/1" else None

    es = archive_entries(Archive("i24news", "k.co.il", "f/{n}", newest=1), get, dt.date(2026, 10, 5),
                         dt.date(2026, 10, 7))  # fmt: skip
    assert [e.day for e in es] == [dt.date(2026, 10, 6)]


def test_the_backfill_lets_a_due_live_run_go_first() -> None:
    class Live:
        def __init__(self) -> None:
            self.calls = 0
            self.old = dt.datetime.now(UTC) - dt.timedelta(minutes=14)  # the next run is about to start

        def last_live_run(self) -> tuple[dt.datetime | None, bool]:
            self.calls += 1  # due at first; a run starts, then finishes on the third look
            if self.calls == 1:
                return self.old, False
            return dt.datetime.now(UTC), self.calls == 2

    live = Live()
    assert bf_run.wait_for_live(live, wait_s=10, poll_s=0)  # type: ignore[arg-type]
    assert live.calls == 3


def test_a_recent_live_run_means_no_wait() -> None:
    class Live:
        def last_live_run(self) -> tuple[dt.datetime | None, bool]:
            return dt.datetime.now(UTC) - dt.timedelta(minutes=3), False

    t0 = dt.datetime.now(UTC)
    assert bf_run.wait_for_live(Live(), wait_s=10, poll_s=5)  # type: ignore[arg-type]
    assert dt.datetime.now(UTC) - t0 < dt.timedelta(seconds=1)


def test_the_lock_is_free_while_pages_are_read_and_titles_embedded(
    world: tuple[FakeRepository, FakeStore, list[Entry], list[list[str]], PageCache],
) -> None:
    repo, _, entries, _, _ = world
    bf = _backfill(world)
    seen: list[bool] = []
    embed = bf.embedder.embed

    def spy(texts: Sequence[str]) -> Any:
        seen.append(repo.locked)
        return embed(texts)

    bf.embedder.embed = spy  # type: ignore[method-assign]
    bf.day(D1, entries)
    assert seen == [False]


def test_a_live_run_going_now_is_waited_for_until_it_ends() -> None:
    started = dt.datetime.now(UTC) - dt.timedelta(minutes=2)
    looks = iter([(started, True), (started, True), (started, False)])

    class Live:
        def last_live_run(self) -> tuple[dt.datetime | None, bool]:
            return next(looks)

    assert bf_run.wait_for_live(Live(), wait_s=10, poll_s=0)  # type: ignore[arg-type]
