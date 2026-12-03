from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from pathlib import Path

import httpx
import pytest
import respx

from tests.fakes import FakeRepository
from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.fetch import fetch_all
from zaviot_pipeline.ingest.models import ArticleKind, Feed, FeedType, FetchResult, Item, SourceRef
from zaviot_pipeline.ingest.prepare import SourceDirectory, SourceRow, prepare
from zaviot_pipeline.stages.ingest import run_ingest

FIX = Path(__file__).parent / "fixtures" / "feeds"
NOW = dt.datetime(2026, 12, 3, 16, 0, tzinfo=dt.UTC)
YNET = SourceRow(id="s-ynet", slug="ynet", name="ynet", domain="ynet.co.il", aliases=("YNET", "Ynet"))


def item(
    title: str, url: str, *, source_id: str | None = "s-ynet", hours_ago: float = 1, **kw: object
) -> Item:
    return Item(
        url=url,
        title=title,
        description=None,
        image_url=None,
        published_at=NOW - dt.timedelta(hours=hours_ago),
        kind=ArticleKind.ARTICLE,
        topic=None,
        source_id=source_id,
        **kw,  # type: ignore[arg-type]
    )


# ------------------------------------------------------------------ prepare
def test_prepare_filters_and_dedupes() -> None:
    d = SourceDirectory([YNET])
    google = item(
        "פטור בחוק יסוד",
        "https://news.google.com/rss/articles/X",
        source_id=None,
        source_ref=SourceRef("YNET", "ynet.co.il"),
    )
    items = [
        google,
        item("פטור בחוק יסוד", "https://www.ynet.co.il/a"),
        item("פטור בחוק יסוד!", "https://www.ynet.co.il/a-copy"),  # same outlet + normalised title
        item("הורוסקופ: מזל טלה", "https://www.ynet.co.il/h"),
        item("ישן", "https://www.ynet.co.il/old", hours_ago=100),
        item("עתידי", "https://www.ynet.co.il/future", hours_ago=-5),
    ]
    p = prepare(items, d, now=NOW, max_age_hours=72)
    assert [i.url for i in p.items] == ["https://www.ynet.co.il/a", "https://www.ynet.co.il/future"]
    assert p.items[1].published_at is None  # wrong timezone in the feed: unknown beats wrong
    assert p.dropped == {"junk": 1, "too_old": 1, "duplicate_in_batch": 2}


def test_curated_source_wins_shared_domain() -> None:
    legacy = SourceRow("s-legacy", "crawl-discovery", "Crawl Discovery", "ynet.co.il")
    ynet = SourceRow("s-ynet", "ynet", "ynet", "ynet.co.il", curated=True)
    assert SourceDirectory([legacy, ynet]).resolve(SourceRef("YNET", "ynet.co.il")) == "s-ynet"


def test_source_directory_matches_domain_alias_and_creates() -> None:
    d = SourceDirectory([YNET])
    assert d.resolve(SourceRef("whatever", "ynet.co.il")) == "s-ynet"
    assert d.resolve(SourceRef("Ynet", None)) == "s-ynet"
    new = d.resolve(SourceRef("כאן חדשות", "kan.org.il"))
    assert d.resolve(SourceRef("כאן", "kan.org.il")) == new
    assert [(r.slug, r.domain) for r in d.created] == [("kan-org-il", "kan.org.il")]


# ------------------------------------------------------------------ fetch
FEED = Feed(
    id="f1",
    url="https://feeds.example.co.il/rss",
    type=FeedType.RSS,
    kind=ArticleKind.ARTICLE,
    source_id="s1",
    etag='"v1"',
)


@respx.mock
def test_fetch_conditional_get_and_retry() -> None:
    route = respx.get(FEED.url).mock(
        side_effect=[httpx.Response(503), httpx.Response(200, content=b"<rss/>", headers={"ETag": '"v2"'})]
    )
    [r] = __import__("asyncio").run(fetch_all([FEED], retries=2))
    assert r.ok
    assert r.body == b"<rss/>"
    assert r.etag == '"v2"'
    assert route.calls[0].request.headers["If-None-Match"] == '"v1"'
    assert route.call_count == 2


@respx.mock
def test_fetch_304_and_403() -> None:
    other = Feed(
        id="f2",
        url="https://blocked.example.co.il/rss",
        type=FeedType.RSS,
        kind=ArticleKind.ARTICLE,
        source_id="s1",
    )
    respx.get(FEED.url).mock(return_value=httpx.Response(304))
    blocked = respx.get(other.url).mock(return_value=httpx.Response(403))
    r1, r2 = __import__("asyncio").run(fetch_all([FEED, other], retries=2))
    assert r1.ok
    assert r1.body is None
    assert r1.etag == '"v1"'
    assert not r2.ok
    assert r2.error == "HTTP 403"
    assert blocked.call_count == 1  # no retry on 403


@respx.mock
def test_fetch_network_error_is_recorded_not_raised() -> None:
    respx.get(FEED.url).mock(side_effect=httpx.ConnectTimeout("slow"))
    [r] = __import__("asyncio").run(fetch_all([FEED], retries=1))
    assert not r.ok
    assert r.error is not None
    assert "ConnectTimeout" in r.error


# ------------------------------------------------------------------ stage
def fixture_fetcher(mapping: dict[str, str | None]):
    async def fetch(feeds: Sequence[Feed]) -> list[FetchResult]:
        out: list[FetchResult] = []
        for f in feeds:
            name = mapping[f.id]
            if name is None:
                out.append(FetchResult(f, None, 403, "HTTP 403"))
            else:
                out.append(FetchResult(f, (FIX / name).read_bytes(), 200))
        return out

    return fetch


async def no_images(targets: Sequence[tuple[str, str]]) -> dict[str, str]:
    return {aid: "https://img.example/x.jpg" for aid, _ in targets[:1]}


def make_repo() -> FakeRepository:
    feeds = [
        Feed(
            id="ynet",
            url="https://www.ynet.co.il/rss",
            type=FeedType.RSS,
            kind=ArticleKind.ARTICLE,
            source_id="s-ynet",
        ),
        Feed(
            id="maariv",
            url="https://www.maariv.co.il/rss",
            type=FeedType.RSS,
            kind=ArticleKind.FLASH,
            source_id="s-maariv",
        ),
        Feed(
            id="gnews",
            url="https://news.google.com/rss/headlines/section/topic/NATION",
            type=FeedType.GOOGLE_NEWS,
            kind=ArticleKind.ARTICLE,
            source_id=None,
        ),
        Feed(
            id="c14",
            url="https://www.c14.co.il/feed/",
            type=FeedType.RSS,
            kind=ArticleKind.ARTICLE,
            source_id="s-c14",
            last_ok_at=NOW - dt.timedelta(hours=1),  # failing, not yet dead
        ),
        Feed(
            id="html",
            url="https://www.israelhayom.co.il/rss",
            type=FeedType.RSS,
            kind=ArticleKind.ARTICLE,
            source_id="s-ih",
            last_ok_at=NOW - dt.timedelta(hours=1),
        ),
    ]
    sources = [YNET, SourceRow("s-maariv", "maariv", "מעריב", "maariv.co.il")]
    return FakeRepository(feeds, sources)


MAPPING: dict[str, str | None] = {
    "ynet": "ynet.xml",
    "maariv": "maariv.xml",
    "gnews": "gnews.xml",
    "c14": None,
    "html": "blocked.html",
}


def test_ingest_stage_end_to_end_with_fakes() -> None:
    repo = make_repo()
    counts = run_ingest(repo, Settings(), now=NOW, fetcher=fixture_fetcher(MAPPING), image_finder=no_images)
    assert counts["feeds"] == 5
    assert counts["feeds_failed"] == 2  # 403 and an HTML block page
    assert counts["feeds_dead"] == 0  # both last worked an hour ago
    assert counts["inserted"] == len(repo.articles) > 0
    assert counts["images_found"] == 0  # every outlet item in the fixtures carries an image already
    assert {f.feed.id: f.ok for f in repo.fetches} == {
        "ynet": True,
        "maariv": True,
        "gnews": True,
        "c14": False,
        "html": False,
    }
    kinds = {a["kind"] for a in repo.articles.values() if a["source_id"] == "s-maariv"}
    assert kinds == {ArticleKind.FLASH}
    # Google News items attach to known outlets by domain; unknown outlets become new sources
    assert counts["sources_created"] == len(repo.sources) - 2

    again = run_ingest(repo, Settings(), now=NOW, fetcher=fixture_fetcher(MAPPING), image_finder=no_images)
    assert again["inserted"] == 0  # idempotent
    assert again["already_stored"] == counts["inserted"]


def test_ingest_rolls_back_on_store_failure() -> None:
    repo = make_repo()
    repo.fail_on = "store_articles"
    with pytest.raises(RuntimeError, match="injected"):
        run_ingest(repo, Settings(), now=NOW, fetcher=fixture_fetcher(MAPPING), image_finder=no_images)
    assert repo.articles == {}
    assert repo.fetches == []
    assert len(repo.sources) == 2


def test_og_image() -> None:
    from zaviot_pipeline.ingest.images import og_image

    html = """<head><meta name="x" content="y"><meta content="https://i.co/a.jpg?w=1&amp;h=2"
              property="og:image"></head>"""
    assert og_image(html) == "https://i.co/a.jpg?w=1&h=2"
    assert og_image("<meta name='twitter:image' content='https://i.co/b.png'>") == "https://i.co/b.png"
    assert og_image("<meta property='og:title' content='x'>") is None
