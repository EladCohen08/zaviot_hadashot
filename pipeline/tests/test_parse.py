from __future__ import annotations

import datetime as dt
from pathlib import Path

import pytest

from zaviot_pipeline.ingest.models import ArticleKind, Feed, FeedType, Topic
from zaviot_pipeline.ingest.parse import FeedParseError, parse_feed

FIX = Path(__file__).parent / "fixtures" / "feeds"


def rss(name: str, kind: ArticleKind = ArticleKind.ARTICLE) -> Feed:
    return Feed(
        id=f"f-{name}", url=f"https://example.co.il/{name}.xml", type=FeedType.RSS, kind=kind, source_id="s1"
    )


@pytest.mark.parametrize("name", ["ynet", "walla", "haaretz", "inn", "maariv"])
def test_real_outlet_feeds_parse(name: str) -> None:
    items = parse_feed(rss(name), (FIX / f"{name}.xml").read_bytes())
    assert len(items) == 4
    for it in items:
        assert it.title
        assert it.title == it.title.strip()
        assert it.url.startswith("https://")
        assert it.published_at is not None
        assert it.published_at.tzinfo is not None
        assert it.source_id == "s1"
        assert it.description is None or "<" not in it.description


def test_ynet_image_from_description_and_timezone() -> None:
    first = parse_feed(rss("ynet"), (FIX / "ynet.xml").read_bytes())[0]
    assert first.image_url is not None
    assert first.image_url.startswith("https://ynet-pic1.yit.co.il/")
    # "Thu, 03 Dec 2026 17:40:40 +0200" -> 15:40:40 UTC
    assert first.published_at == dt.datetime(2026, 12, 3, 15, 40, 40, tzinfo=dt.UTC)
    assert first.description is not None
    assert first.description.startswith("פרסום ראשון")


def test_google_news_title_source_and_topic() -> None:
    feed = Feed(
        id="g",
        url="https://news.google.com/rss/headlines/section/topic/WORLD?hl=iw&gl=IL&ceid=IL:iw",
        type=FeedType.GOOGLE_NEWS,
        kind=ArticleKind.ARTICLE,
        source_id=None,
    )
    items = parse_feed(feed, (FIX / "gnews.xml").read_bytes())
    assert len(items) == 4
    first = items[0]
    assert not first.title.endswith("YNET")
    assert first.source_ref is not None
    assert first.source_ref.domain == "ynet.co.il"
    assert first.source_id is None
    assert first.description is None
    assert first.topic is Topic.WORLD
    assert first.url.startswith("https://news.google.com/rss/articles/")
    assert "oc=" not in first.url


def test_windows_1255_and_bare_ampersands() -> None:
    items = parse_feed(rss("quirks", ArticleKind.FLASH), (FIX / "quirks-1255.xml").read_bytes())
    assert items[0].title == "נתניהו & גנץ נפגשו בירושלים"
    assert items[0].url == "https://www.themarker.com/news/2026-12-03/ty-article/1"
    assert items[0].kind is ArticleKind.FLASH
    assert len(items) == 2  # junk is filtered later, in prepare()


def test_block_page_is_an_error() -> None:
    with pytest.raises(FeedParseError):
        parse_feed(rss("blocked"), (FIX / "blocked.html").read_bytes())
