"""Coverage and health: news sitemaps, Google News `site:` feeds, fallback selection, Retry-After, run budget,
dead/stale feeds, the coverage report. Fixtures are trimmed real responses (2026-12-03)."""

from __future__ import annotations

import asyncio
import datetime as dt
import re
from dataclasses import replace
from pathlib import Path

import httpx
import pytest
import respx

from tests.test_ingest import MAPPING, NOW, fixture_fetcher, make_repo, no_images
from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.coverage import FeedRow, OutletRow, render
from zaviot_pipeline.ingest.fetch import fetch_all, retry_after_s
from zaviot_pipeline.ingest.models import ArticleKind, Feed, FeedParseError, FeedType, FetchResult
from zaviot_pipeline.ingest.parse import parse_body
from zaviot_pipeline.ingest.prepare import SourceDirectory, SourceRow, prepare, strip_outlet_suffix
from zaviot_pipeline.stages.ingest import feed_problems, run_ingest, select_feeds

FIX = Path(__file__).parent / "fixtures" / "feeds"


def feed(fid: str, ftype: FeedType = FeedType.SITEMAP, source: str | None = "s-x", **kw: object) -> Feed:
    return Feed(
        id=fid,
        url=f"https://example.co.il/{fid}",
        type=ftype,
        kind=ArticleKind.ARTICLE,
        source_id=source,
        **kw,  # type: ignore[arg-type]
    )


# ------------------------------------------------------------------ news sitemaps
@pytest.mark.parametrize(
    ("name", "first_url", "first_title"),
    [
        (
            "ynet",  # default namespace + news:, +02:00 offsets
            "https://www.ynet.co.il/news/article/bkvpom1gxl",
            "גבר נפצע קשה ואישה נפצעה בינוני בתאונת דרכים בשגב שלום",
        ),
        (
            "globes",  # UTF-8 BOM before <?xml, news:keywords and stock tickers
            "https://www.globes.co.il/news/article.aspx?did=1001566193",
            'המשקיעה הגדולה באנבידיה וטסלה "נמכרה" - מבלי שהחברה ידעה על כך',
        ),
        ("kikar", "https://www.kikar.co.il/studio-kikar/chanukah-candle-lighting-halacha-guide", None),
        ("walla", "https://www.walla.co.il/news/breaking-news/383964473", None),  # CDATA titles, lang "heb"
        (
            "sport5",
            "https://www.sport5.co.il/articles.aspx?FolderID=416&docID=570009",
            None,
        ),  # &amp; in <loc>
    ],
)
def test_news_sitemaps(name: str, first_url: str, first_title: str | None) -> None:
    items = parse_body(feed(name), (FIX / f"sitemap-{name}.xml").read_bytes())
    assert len(items) == 4
    assert items[0].url == first_url
    if first_title:
        assert items[0].title == first_title
    assert all(it.title and it.published_at and it.published_at.tzinfo for it in items)
    assert all(it.source_id == "s-x" and it.feed_id == name and it.description is None for it in items)


def test_sitemap_times_and_images() -> None:
    [ynet, *_] = parse_body(feed("y"), (FIX / "sitemap-ynet.xml").read_bytes())
    assert ynet.published_at == dt.datetime(2026, 12, 3, 16, 41, 21, tzinfo=dt.UTC)  # +02:00 -> UTC
    [kikar, *_] = parse_body(feed("k"), (FIX / "sitemap-kikar.xml").read_bytes())
    assert kikar.published_at == dt.datetime(2026, 12, 3, 16, 36, 42, tzinfo=dt.UTC)  # Z
    assert kikar.image_url is not None
    assert kikar.image_url.startswith("https://i.kikar.co.il/")  # <image:loc>, not the article <loc>


def test_sitemap_index_and_html_are_errors_not_crashes() -> None:
    with pytest.raises(FeedParseError, match="urlset"):
        parse_body(feed("i"), (FIX / "sitemap-index-haaretz.xml").read_bytes())
    with pytest.raises(FeedParseError):
        parse_body(feed("b"), b"<html><body>Access denied</body>")


def test_sitemap_quirks_gzip_bare_amp_naive_time_and_image_title() -> None:
    import gzip

    body = """<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
      xmlns:n="http://www.google.com/schemas/sitemap-news/0.9"
      xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
      <url><image:image><image:loc>https://img.co.il/1.jpg</image:loc><image:title>not this</image:title>
        </image:image><loc>https://a.co.il/x?id=1&utm_source=rss</loc>
        <n:news><n:publication_date>2026-12-03T10:00:00</n:publication_date>
          <n:title>ביבי & גנץ</n:title></n:news>
      </url>
      <url><loc>https://a.co.il/no-title</loc></url>
    </urlset>""".encode()
    [it] = parse_body(feed("g"), gzip.compress(body))
    assert it.url == "https://a.co.il/x?id=1"
    assert it.title == "ביבי & גנץ"
    assert it.image_url == "https://img.co.il/1.jpg"
    assert it.published_at == dt.datetime(2026, 12, 3, 8, 0, tzinfo=dt.UTC)  # naive = Israel time


# ------------------------------------------------------------------ Google News site: feeds
def test_google_site_feed_attributes_to_its_outlet() -> None:
    f = feed("gn-c14", FeedType.GOOGLE_NEWS, "s-c14")
    items = parse_body(f, (FIX / "gnews-site-c14.xml").read_bytes())
    assert len(items) == 3
    assert {it.source_id for it in items} == {"s-c14"}
    assert all(it.source_ref is None and it.description is None for it in items)
    assert items[0].title == 'המכשולים שמפרידים בין איזנקוט ללשכת רה"מ - ושתיקת נתניהו'  # " - C14" removed
    assert all(it.url.startswith("https://news.google.com/rss/articles/") for it in items)


def test_strip_outlet_suffix() -> None:
    names = ("וואלה", "walla", "walla.co.il")
    assert strip_outlet_suffix('מקורבו של בנט: "לא קל" | וואלה חדשות', names) == 'מקורבו של בנט: "לא קל"'
    assert strip_outlet_suffix("כותרת - Walla", names) == "כותרת"
    assert strip_outlet_suffix("פייגלין נשאל - זו הייתה תשובתו | צפו", names) == (
        "פייגלין נשאל - זו הייתה תשובתו | צפו"  # tail is not the outlet
    )


def test_google_and_outlet_copies_of_one_article_dedupe() -> None:
    walla = SourceRow("s-w", "walla", "וואלה", "walla.co.il", ("Walla",))
    base = parse_body(feed("w", source="s-w"), (FIX / "sitemap-walla.xml").read_bytes())[0]
    google = replace(
        base, url="https://news.google.com/rss/articles/CBMi1", title=base.title + " | וואלה חדשות"
    )
    p = prepare([google, base], SourceDirectory([walla]), now=NOW, max_age_hours=72)
    assert [it.url for it in p.items] == [base.url]  # the outlet's own link wins
    assert p.dropped["duplicate_in_batch"] == 1


# ------------------------------------------------------------------ fallback selection
def test_fallback_runs_only_while_the_outlet_has_no_healthy_feed() -> None:
    gtopic = feed("topic", FeedType.GOOGLE_NEWS, None, priority=100)
    rss = feed("rss", FeedType.RSS, "s-a")
    fb_a = feed("fb-a", FeedType.GOOGLE_NEWS, "s-a", priority=100)
    supplement = feed("sup-a", FeedType.GOOGLE_NEWS, "s-a", priority=50)  # always on
    fb_b = feed("fb-b", FeedType.GOOGLE_NEWS, "s-b", priority=100)  # outlet b has no other feed
    run, standby = select_feeds([gtopic, rss, fb_a, supplement, fb_b], NOW)
    assert [f.id for f in run] == ["topic", "rss", "sup-a", "fb-b"]
    assert [f.id for f in standby] == ["fb-a"]

    for broken in (
        replace(rss, consecutive_failures=2),
        replace(rss, last_item_at=NOW - dt.timedelta(hours=30)),  # answers 200, nothing new for a day
    ):
        run, standby = select_feeds([broken, fb_a], NOW)
        assert [f.id for f in run] == ["rss", "fb-a"]
        assert standby == []
    run, _ = select_feeds([replace(rss, consecutive_failures=1), fb_a], NOW)  # one blip is tolerated
    assert [f.id for f in run] == ["rss"]


# ------------------------------------------------------------------ health
def test_dead_and_stale_feeds() -> None:
    six = dt.timedelta(hours=6)
    results = [
        FetchResult(feed("never", last_ok_at=None), None, 403, "HTTP 403"),
        FetchResult(feed("old", last_ok_at=NOW - dt.timedelta(hours=7)), None, 500, "HTTP 500"),
        FetchResult(feed("blip", last_ok_at=NOW - dt.timedelta(hours=1)), None, 500, "HTTP 500"),
        FetchResult(feed("skip"), None, None, "run budget spent", skipped=True),
        FetchResult(feed("stale"), b"", 200, item_count=5, newest_item_at=NOW - dt.timedelta(days=2)),
        FetchResult(feed("fresh"), b"", 200, item_count=5, newest_item_at=NOW),
        FetchResult(feed("304"), None, 304),
    ]
    results.append(  # never worked, but created 10 minutes ago: not dead yet
        FetchResult(feed("new", created_at=NOW - dt.timedelta(minutes=10)), None, 503, "HTTP 503")
    )
    dead, stale = feed_problems(results, NOW, six)
    assert [r.feed.id for r in dead] == ["never", "old"]
    assert [r.feed.id for r in stale] == ["stale"]


def test_stage_records_item_counts_and_flags_dead_feeds() -> None:
    repo = make_repo()
    repo.feeds = [replace(f, last_ok_at=None) if f.id == "c14" else f for f in repo.feeds]
    counts = run_ingest(repo, Settings(), now=NOW, fetcher=fixture_fetcher(MAPPING), image_finder=no_images)
    assert counts["feeds_dead"] == 1  # c14 never worked
    by_id = {r.feed.id: r for r in repo.fetches}
    assert by_id["ynet"].item_count
    assert by_id["ynet"].newest_item_at
    assert by_id["c14"].item_count is None


def test_dead_feed_makes_the_run_partial() -> None:
    from tests.fakes import FakeEmbedder, FakeSummarizer
    from zaviot_pipeline.runner import run_once

    repo = make_repo()
    repo.feeds = [replace(f, last_ok_at=None) if f.id == "c14" else f for f in repo.feeds]
    out = run_once(
        repo,
        Settings(join_threshold=0.95),
        embedder=FakeEmbedder(),
        summarizer=FakeSummarizer(),
        now=lambda: NOW,
        fetcher=fixture_fetcher(MAPPING),
        image_finder=no_images,
    )
    assert out.status == "PARTIAL"
    assert out.exit_code == 0
    assert out.counts["feeds_dead"] == 1


# ------------------------------------------------------------------ fetch politeness
def test_retry_after_parsing() -> None:
    assert retry_after_s("7") == 7
    assert retry_after_s("3600") == 30  # capped
    assert retry_after_s("Thu, 03 Dec 2026 16:00:10 GMT", now=NOW.timestamp()) == pytest.approx(10)
    assert retry_after_s("soon") is None
    assert retry_after_s(None) is None


@respx.mock
def test_429_honours_retry_after_then_succeeds() -> None:
    f = feed("rl", FeedType.RSS)
    route = respx.get(f.url).mock(
        side_effect=[
            httpx.Response(429, headers={"Retry-After": "0"}),
            httpx.Response(200, content=b"<rss/>"),
        ]
    )
    [r] = asyncio.run(fetch_all([f], retries=2))
    assert r.ok
    assert route.call_count == 2


@respx.mock
def test_503_retry_after_is_never_shortened(monkeypatch: pytest.MonkeyPatch) -> None:
    import zaviot_pipeline.ingest.fetch as fetch_mod

    slept: list[float] = []

    async def fake_sleep(s: float) -> None:
        slept.append(s)

    monkeypatch.setattr(fetch_mod.asyncio, "sleep", fake_sleep)
    f = feed("busy", FeedType.RSS)
    respx.get(f.url).mock(
        side_effect=[
            httpx.Response(503, headers={"Retry-After": "10"}),
            httpx.Response(200, content=b"<rss/>"),
        ]
    )
    [r] = asyncio.run(fetch_all([f], retries=1))
    assert r.ok
    assert slept
    assert min(slept) >= 10


@respx.mock
def test_run_budget_skips_instead_of_failing() -> None:
    async def slow(_: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5)
        return httpx.Response(200, content=b"<rss/>")

    fs = [feed(f"s{i}", FeedType.RSS) for i in range(2)]
    for f in fs:
        respx.get(f.url).mock(side_effect=slow)
    results = asyncio.run(fetch_all(fs, budget_s=1.5, per_host=1))
    assert all(r.skipped and not r.ok for r in results)


# ------------------------------------------------------------------ coverage report
def test_coverage_render() -> None:
    def frow(url: str, **kw: object) -> FeedRow:
        base: dict[str, object] = {
            "url": url,
            "path": "RSS",
            "priority": 0,
            "enabled": True,
            "disabled_reason": None,
            "last_ok_at": NOW,
            "failures": 0,
            "last_error": None,
            "last_item_count": 10,
            "last_item_at": NOW,
        }
        return FeedRow(**(base | kw))  # type: ignore[arg-type]

    rows = [
        OutletRow("ynet", "ynet", 120, {"SITEMAP": 90, "RSS": 30}, [frow("https://ynet/rss")]),
        OutletRow(
            "c14",
            "ערוץ 14",
            0,
            {},
            [
                frow("https://c14/feed", enabled=False, disabled_reason="403 Cloudflare"),
                frow(
                    "https://gn/c14",
                    last_ok_at=NOW - dt.timedelta(hours=8),
                    failures=30,
                    last_error="HTTP 429",
                ),
            ],
        ),
        OutletRow("hamodia", "המודיע", 0, {}, []),
    ]
    text = render(rows, 24, NOW)
    assert re.search(r"^ynet +ok +120  sitemap=90 rss=30", text, re.M)
    assert re.search(r"^c14 +SILENT +0", text, re.M)
    assert re.search(r"^hamodia +no feed", text, re.M)
    assert "1/3 outlets yielded" in text
    assert re.search(r"DEAD +c14 .*HTTP 429", text)
    assert re.search(r"off +c14 .*403 Cloudflare", text)


def test_coverage_fallback_on_standby_is_not_dead() -> None:
    old = NOW - dt.timedelta(days=2)
    rss = FeedRow("https://y/rss", "RSS", 0, True, None, NOW, 0, None, 10, NOW)
    fb = FeedRow("https://gn/y", "GOOGLE_SITE", 100, True, None, old, 4, "HTTP 503", None, None, standby=True)
    assert rss.healthy(NOW)
    assert fb.state(NOW) == "standby"
    assert OutletRow("y", "y", 5, {"RSS": 5}, [rss, fb]).status(NOW) == "ok"


def test_google_copy_with_a_reworded_title_dedupes_in_batch() -> None:
    from zaviot_pipeline.text import trigram_similarity

    ynet = SourceRow("s-y", "ynet", "ynet", "ynet.co.il")
    outlet = parse_body(feed("y", source="s-y"), (FIX / "sitemap-ynet.xml").read_bytes())[0]
    google = replace(outlet, url="https://news.google.com/rss/articles/X", title=outlet.title + " הלילה")
    other = replace(outlet, url="https://news.google.com/rss/articles/Y", title="הכנסת אישרה את התקציב")
    assert (
        trigram_similarity(google.title, outlet.title) >= 0.6 > trigram_similarity(other.title, outlet.title)
    )
    p = prepare([google, other, outlet], SourceDirectory([ynet]), now=NOW, max_age_hours=72)
    assert sorted(it.url for it in p.items) == sorted([outlet.url, other.url])


def test_google_author_and_tag_pages_are_junk() -> None:
    d = SourceDirectory([SourceRow("s-z", "zman", "זמן ישראל", "zman.co.il")])
    base = parse_body(feed("z", source="s-z"), (FIX / "sitemap-ynet.xml").read_bytes())[0]
    items = [
        replace(base, url=f"https://news.google.com/rss/articles/{n}", title=t)
        for n, t in enumerate(["Live Tracker", "evyatar111", "הכנסת אישרה את התקציב"])
    ]
    p = prepare(items, d, now=NOW, max_age_hours=72)
    assert [it.title for it in p.items] == ["הכנסת אישרה את התקציב"]
    assert p.dropped["junk"] == 2
