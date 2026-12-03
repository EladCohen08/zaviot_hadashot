"""Contract tests: the SQL in db.py against the real schema v2 migration."""

from __future__ import annotations

import datetime as dt

import pytest

from zaviot_pipeline.db import PostgresRepository
from zaviot_pipeline.evaluation.fixture import load_fixture
from zaviot_pipeline.ingest.models import ArticleKind, FeedType, FetchResult, Item
from zaviot_pipeline.ingest.pages import PageInfo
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
        repo.save_pages({aid: PageInfo(True, lead="ליד", image_url="https://img/1.jpg", paywalled=True)})
    assert repo.conn.execute("SELECT image_url, lead, paywalled FROM article").fetchone() == (
        "https://img/1.jpg",
        "ליד",
        True,
    )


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


def test_feed_health_columns_and_feed_id(repo: PostgresRepository) -> None:
    seed(repo)
    repo.conn.execute(
        """INSERT INTO source_feed (id, source_id, url, type, priority, consecutive_failures)
           VALUES ('f3', 's-ynet', 'https://www.ynet.co.il/sitemap', 'SITEMAP', 100, 3)"""
    )
    f1, f2, f3 = repo.load_feeds()
    assert (f3.type, f3.priority, f3.consecutive_failures, f3.is_fallback) == (FeedType.SITEMAP, 100, 3, True)
    newest = NOW.replace(microsecond=0)
    with repo.transaction():
        repo.record_fetches(
            [
                FetchResult(f1, b"", 200, item_count=7, newest_item_at=newest),
                FetchResult(f2, None, None, "run budget spent", skipped=True),  # untouched
                FetchResult(f3, None, 304),  # not modified: keeps count, resets failures
            ]
        )
    rows = repo.conn.execute(
        "SELECT id, last_item_count, last_item_at, last_fetched_at IS NOT NULL, consecutive_failures "
        "FROM source_feed ORDER BY id"
    ).fetchall()
    assert rows == [("f1", 7, newest, True, 0), ("f2", None, None, False, 0), ("f3", None, None, True, 0)]
    assert repo.load_feeds()[0].last_item_at == newest

    a, b = item("א", "https://www.ynet.co.il/1"), item("ב", "https://www.ynet.co.il/2")
    a.feed_id, b.feed_id = "f1", "no-such-feed"
    with repo.transaction():
        repo.store_articles([a, b])
    got = repo.conn.execute("SELECT url, feed_id FROM article ORDER BY url").fetchall()
    assert got == [("https://www.ynet.co.il/1", "f1"), ("https://www.ynet.co.il/2", None)]


def test_google_copy_with_a_reworded_title_is_one_article(repo: PostgresRepository) -> None:
    seed(repo)
    outlet = 'מקורבו של בנט: "זה לא קל, אבל ממשיכים קדימה"'
    google = 'מקורבו של בנט לוואלה: "זה לא קל, אבל ממשיכים קדימה"'
    with repo.transaction():
        repo.store_articles([item(outlet, "https://www.ynet.co.il/a")])
    with repo.transaction():  # the Google copy arrives later: skipped
        r = repo.store_articles([item(google, "https://news.google.com/rss/articles/G1")])
    assert (len(r.inserted), r.skipped) == (0, 1)
    with repo.transaction():  # a different story from the same outlet is not swallowed
        r = repo.store_articles([item("שתי צעירות נפצעו קשה", "https://news.google.com/rss/articles/G2")])
    assert len(r.inserted) == 1
    with repo.transaction():  # Google first, outlet link later: the Google row is upgraded
        repo.store_articles(
            [item("הכנסת אישרה את התקציב בקריאה שלישית", "https://news.google.com/rss/articles/G3")]
        )
        r = repo.store_articles(
            [item("הכנסת אישרה את התקציב בקריאה שלישית הלילה", "https://www.ynet.co.il/b")]
        )
    assert (len(r.inserted), r.upgraded) == (0, 1)
    with repo.transaction():  # two outlet links with similar titles stay two articles (live updates)
        r = repo.store_articles([item(outlet + " עדכון", "https://www.ynet.co.il/c")])
    assert len(r.inserted) == 1


def test_google_row_upgrades_to_its_best_match_not_the_first(repo: PostgresRepository) -> None:
    # review finding: an earlier, merely similar outlet link must not take the Google row's place
    seed(repo)
    with repo.transaction():
        repo.store_articles(
            [item("הכנסת אישרה את התקציב בקריאה שלישית", "https://news.google.com/rss/articles/G")]
        )
    with repo.transaction():
        r = repo.store_articles(
            [
                item("הכנסת אישרה את התקציב בקריאה ראשונה", "https://www.ynet.co.il/first"),
                item("הכנסת אישרה את התקציב בקריאה שלישית", "https://www.ynet.co.il/third"),
            ]
        )
    assert (r.upgraded, len(r.inserted)) == (1, 1)
    rows = {str(u): str(t) for u, t in repo.conn.execute("SELECT url, title FROM article").fetchall()}
    assert rows == {
        "https://www.ynet.co.il/third": "הכנסת אישרה את התקציב בקריאה שלישית",
        "https://www.ynet.co.il/first": "הכנסת אישרה את התקציב בקריאה ראשונה",
    }


def test_daily_live_blogs_from_google_stay_separate(repo: PostgresRepository) -> None:
    seed(repo)
    day12, day13 = (
        item("עדכונים שוטפים: המלחמה באיראן, יום 12", "https://news.google.com/rss/articles/D12"),
        item("עדכונים שוטפים: המלחמה באיראן, יום 13", "https://news.google.com/rss/articles/D13"),
    )
    day12.published_at = NOW - dt.timedelta(days=1)
    with repo.transaction():
        repo.store_articles([day12])
    with repo.transaction():  # Google vs Google and a day apart: both kept
        assert len(repo.store_articles([day13]).inserted) == 1


def test_empty_body_keeps_the_last_item_date(repo: PostgresRepository) -> None:
    seed(repo)
    f1, _ = repo.load_feeds()
    old = (NOW - dt.timedelta(days=3)).replace(microsecond=0)
    with repo.transaction():
        repo.record_fetches([FetchResult(f1, b"", 200, item_count=3, newest_item_at=old)])
        repo.record_fetches([FetchResult(f1, b"", 200, item_count=0, newest_item_at=None)])
    f1 = repo.load_feeds()[0]
    assert f1.last_item_at == old  # still stale, so the outlet's fallback still runs
    assert f1.created_at is not None


def test_pages_queue_and_syndication(repo: PostgresRepository) -> None:
    seed(repo)
    with repo.transaction():
        repo.create_sources([SourceRow("s-w", "walla", "וואלה", "walla.co.il")])
        stored = repo.store_articles(
            [
                item("א", "https://www.ynet.co.il/a"),
                item("ג", "https://www.ynet.co.il/c"),
                item("ד", "https://walla.co.il/d", source_id="s-w"),
                item("ה", "https://news.google.com/rss/articles/E"),
            ]
        )
    ids = {it.url: aid for aid, it in stored.inserted}
    targets = repo.articles_to_read(NOW - dt.timedelta(hours=1), 10)
    assert {t.url for t in targets} == set(ids) - {"https://news.google.com/rss/articles/E"}
    a, c, d = (
        ids[u] for u in ("https://www.ynet.co.il/a", "https://www.ynet.co.il/c", "https://walla.co.il/d")
    )
    with repo.transaction():
        repo.save_pages(
            {
                a: PageInfo(True, lead="ליד א", paywalled=True),
                c: PageInfo(False, error="HTTP 403"),  # tried: not read again
                d: PageInfo(True, lead="ליד ד", image_url="https://img.example/d.jpg"),
            }
        )
        repo.mark_syndicated({d: a})
    rows = {
        str(r[0]): r[1:]
        for r in repo.conn.execute(
            "SELECT id, url, lead, paywalled, image_url, syndicated_of_id FROM article"
        )
    }
    assert rows[a] == ("https://www.ynet.co.il/a", "ליד א", True, None, None)
    assert rows[c][1] is None
    assert rows[d] == ("https://walla.co.il/d", "ליד ד", None, "https://img.example/d.jpg", a)
    assert repo.articles_to_read(NOW - dt.timedelta(hours=1), 10) == []
    assert {r.id for r in repo.recent_leads(NOW - dt.timedelta(hours=1))} == {a, d}
