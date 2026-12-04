"""Contract tests: the backfill's own queries and one replayed day against the real schema."""

from __future__ import annotations

import datetime as dt
import functools
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from pathlib import Path

import pytest

from tests.fakes import FakeEmbedder
from tests.test_stages import cos_model
from zaviot_pipeline.backfill import run as bf_run
from zaviot_pipeline.backfill.archives import Entry, day_bounds
from zaviot_pipeline.backfill.pagecache import PageCache
from zaviot_pipeline.backfill.pg import PostgresBackfillStore
from zaviot_pipeline.backfill.run import Backfill
from zaviot_pipeline.config import Settings
from zaviot_pipeline.db import PostgresRepository
from zaviot_pipeline.ingest.models import ArticleKind, Item
from zaviot_pipeline.ingest.pages import PageInfo, PageTarget
from zaviot_pipeline.ingest.prepare import SourceRow
from zaviot_pipeline.stages.cluster import run_cluster

DAY = dt.date(2026, 10, 5)
T0 = day_bounds(DAY)[0]


def _sources(repo: PostgresRepository) -> None:
    with repo.transaction():
        repo.create_sources(
            [
                SourceRow("s-ynet", "ynet", "ynet", "ynet.co.il"),
                SourceRow("s-walla", "walla", "W", "walla.co.il"),
            ]
        )
        repo.conn.execute("UPDATE source SET curated = true")


def _item(url: str, title: str, src: str, at: dt.datetime) -> Item:
    return Item(url, title, None, None, at, ArticleKind.ARTICLE, None, src)


def test_store_queries(repo: PostgresRepository) -> None:
    _sources(repo)
    store = PostgresBackfillStore(repo.conn)
    with repo.transaction():
        [(aid, _)] = repo.store_articles(
            [_item("https://ynet.co.il/a", "שריפה בחיפה", "s-ynet", T0)]
        ).inserted
    assert store.stored_urls(["https://ynet.co.il/a", "https://ynet.co.il/b"]) == {"https://ynet.co.il/a"}
    probes = [
        _item("https://ynet.co.il/%D7%90", "שריפה  בחיפה", "s-ynet", T0 + dt.timedelta(hours=30)),
        _item("https://ynet.co.il/c", "שריפה בחיפה", "s-ynet", T0 + dt.timedelta(hours=40)),  # another day
        _item("https://walla.co.il/c", "שריפה בחיפה", "s-walla", T0),  # another outlet
    ]
    assert store.same_titles(probes) == {0}
    store.settle([aid])
    row = repo.conn.execute("SELECT ingested_at, published_at FROM article WHERE id = %s", [aid]).fetchone()
    assert row is not None
    assert row[0] == row[1] == T0
    store.touch([aid])
    row = repo.conn.execute("SELECT ingested_at > published_at FROM article WHERE id = %s", [aid]).fetchone()
    assert row == (True,)
    assert store.last_live_run() == (None, False)
    repo.start_run("cron", None)
    newest, running = store.last_live_run()
    assert newest is not None
    assert running
    assert store.size_bytes() > 1_000_000


def test_one_replayed_day_on_postgres(
    repo: PostgresRepository, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(bf_run, "run_cluster", functools.partial(run_cluster, model=cos_model()))
    _sources(repo)
    pages = {
        "https://www.ynet.co.il/1": ("fire: blaze near Haifa", T0 + dt.timedelta(hours=9)),
        "https://www.walla.co.il/2": ("fire: Haifa blaze spreads", T0 + dt.timedelta(hours=10)),
        "https://www.walla.co.il/3": ("cake: recipes", T0 + dt.timedelta(hours=11)),
    }
    entries = [Entry(u.split(".")[1], u, DAY, at, "published") for u, (_, at) in pages.items()]

    async def reader(targets: Sequence[PageTarget]) -> dict[str, PageInfo]:
        return {
            t.article_id: PageInfo(True, lead="lead", image_url="https://img/x.jpg", title=pages[t.url][0],
                                   published_at=pages[t.url][1])
            for t in targets
        }  # fmt: skip

    @contextmanager
    def connect() -> Generator[tuple[PostgresRepository, PostgresBackfillStore]]:
        yield repo, PostgresBackfillStore(repo.conn)

    cache = PageCache(tmp_path / "s.sqlite")
    bf = Backfill(connect, cache, FakeEmbedder(dim=1024), Settings(window_hours=72), reader=reader)
    counts = bf.day(DAY, entries)
    assert (counts["inserted"], counts["embedded"]) == (3, 3)
    rows = repo.conn.execute(
        """SELECT a.url, s.source_count, a.page_fetched_at IS NOT NULL, a.image_url, a.feed_id
           FROM article a JOIN story s ON s.id = a.story_id ORDER BY a.url"""
    ).fetchall()
    assert [(r[0], r[1]) for r in rows] == [
        ("https://www.walla.co.il/2", 2),
        ("https://www.walla.co.il/3", 1),
        ("https://www.ynet.co.il/1", 2),
    ]
    assert all(r[2] and r[3] == "https://img/x.jpg" and r[4] is None for r in rows)
    assert repo.try_lock()  # the day released the pipeline lock
    repo.unlock()
