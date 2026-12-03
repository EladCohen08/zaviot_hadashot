"""Contract tests: the SQL in db.py against the real schema v2 migration."""

from __future__ import annotations

import datetime as dt

import pytest

from zaviot_pipeline.db import PostgresRepository
from zaviot_pipeline.evaluation.fixture import load_fixture
from zaviot_pipeline.ingest.models import ArticleKind, FeedType, FetchResult, Item
from zaviot_pipeline.ingest.prepare import SourceRow
from zaviot_pipeline.text import title_key

NOW = dt.datetime.now(dt.UTC)


def item(title: str, url: str, source_id: str = "s-ynet") -> Item:
    return Item(
        url=url,
        title=title,
        description="lede",
        image_url=None,
        published_at=NOW,
        kind=ArticleKind.ARTICLE,
        topic=None,
        source_id=source_id,
    )


def seed(repo: PostgresRepository) -> None:
    with repo.transaction():
        repo.create_sources([SourceRow("s-ynet", "ynet", "ynet", "ynet.co.il", ("YNET",))])
        repo.conn.execute(
            """INSERT INTO source_feed (id, source_id, url, type, article_kind, priority)
               VALUES ('f1', 's-ynet', 'https://www.ynet.co.il/rss', 'RSS', 'FLASH', 0),
                      ('f2', NULL, 'https://news.google.com/rss', 'GOOGLE_NEWS', 'ARTICLE', 1)"""
        )


def test_title_key_equals_sql_normalize_title(repo: PostgresRepository) -> None:
    titles = sorted(set(load_fixture().all_texts()))
    rows = repo.conn.execute("SELECT t, normalize_title(t) FROM unnest(%s::text[]) AS t", [titles]).fetchall()
    mismatches = [(t, n, title_key(str(t))) for t, n in rows if title_key(str(t)) != n]
    assert mismatches == []
    assert len(rows) > 1400


def test_feeds_and_sources_round_trip(repo: PostgresRepository) -> None:
    seed(repo)
    feeds = repo.load_feeds()
    assert [(f.id, f.type, f.kind, f.source_id) for f in feeds] == [
        ("f1", FeedType.RSS, ArticleKind.FLASH, "s-ynet"),
        ("f2", FeedType.GOOGLE_NEWS, ArticleKind.ARTICLE, None),
    ]
    [src] = repo.load_sources()
    assert src.aliases == ()  # create_sources does not write aliases; the seed does


def test_store_is_idempotent_and_dedupes_by_outlet_title(repo: PostgresRepository) -> None:
    seed(repo)
    with repo.transaction():
        r1 = repo.store_articles(
            [item('צה"ל תקף', "https://www.ynet.co.il/a"), item("אחר", "https://www.ynet.co.il/b")]
        )
    assert len(r1.inserted) == 2
    with repo.transaction():
        r2 = repo.store_articles(
            [item("צה״ל  תקף!", "https://www.ynet.co.il/a-v2"), item("אחר", "https://www.ynet.co.il/b")]
        )
    assert (len(r2.inserted), r2.upgraded, r2.skipped) == (0, 0, 2)
    n, norm = repo.conn.execute("SELECT count(*), min(title_norm) FROM article").fetchone() or (0, "")
    assert n == 2
    assert norm == "אחר"


def test_google_link_upgraded_to_outlet_link(repo: PostgresRepository) -> None:
    seed(repo)
    with repo.transaction():
        repo.store_articles([item("כותרת", "https://news.google.com/rss/articles/X")])
    with repo.transaction():
        r = repo.store_articles([item("כותרת", "https://www.ynet.co.il/real")])
    assert r.upgraded == 1
    assert repo.conn.execute("SELECT url, description FROM article").fetchall() == [
        ("https://www.ynet.co.il/real", "lede")
    ]


def test_store_rolls_back_with_its_transaction(repo: PostgresRepository) -> None:
    seed(repo)

    def crash() -> None:
        with repo.transaction():
            repo.store_articles([item("x", "https://www.ynet.co.il/x")])
            raise RuntimeError("crash mid-stage")

    with pytest.raises(RuntimeError):
        crash()
    assert repo.conn.execute("SELECT count(*) FROM article").fetchone() == (0,)
    with repo.transaction():  # the temp table is still usable after a rollback
        assert len(repo.store_articles([item("x", "https://www.ynet.co.il/x")]).inserted) == 1


def test_record_fetches_and_images(repo: PostgresRepository) -> None:
    seed(repo)
    f1, f2 = repo.load_feeds()
    with repo.transaction():
        repo.record_fetches(
            [FetchResult(f1, b"", 200, None, '"e1"', "Thu"), FetchResult(f2, None, 403, "HTTP 403")]
        )
        repo.record_fetches([FetchResult(f2, None, 403, "HTTP 403")])
    rows = repo.conn.execute(
        "SELECT id, etag, last_error, consecutive_failures, last_ok_at IS NOT NULL "
        "FROM source_feed ORDER BY id"
    ).fetchall()
    assert rows == [("f1", '"e1"', None, 0, True), ("f2", None, "HTTP 403", 2, False)]
    with repo.transaction():
        [(aid, _)] = repo.store_articles([item("x", "https://www.ynet.co.il/x")]).inserted
        repo.set_image_urls({aid: "https://img/1.jpg"})
    assert repo.conn.execute("SELECT image_url FROM article").fetchone() == ("https://img/1.jpg",)


def test_two_google_rows_one_outlet_link_does_not_break_unique_url(repo: PostgresRepository) -> None:
    seed(repo)
    repo.conn.execute(
        """INSERT INTO article (id, url, title, title_norm, source_id)
           VALUES ('g1', 'https://news.google.com/rss/articles/A', 'כותרת', 'כותרת', 's-ynet'),
                  ('g2', 'https://news.google.com/rss/articles/B', 'כותרת', 'כותרת', 's-ynet')"""
    )
    with repo.transaction():
        r = repo.store_articles([item("כותרת", "https://www.ynet.co.il/real")])
    assert r.upgraded == 1
    urls = sorted(str(u) for (u,) in repo.conn.execute("SELECT url FROM article").fetchall())
    assert urls == ["https://news.google.com/rss/articles/B", "https://www.ynet.co.il/real"]
