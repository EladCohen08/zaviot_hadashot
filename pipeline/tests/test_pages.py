"""Article pages -> lead / image / paywall, and syndicated copies. Fixtures: real pages of
2026-12-03 with scripts and styles removed (JSON-LD kept), gzipped; titles and URLs in pages.json."""

from __future__ import annotations

import asyncio
import datetime as dt
import gzip
import json
from pathlib import Path

import httpx
import pytest
import respx

from tests.fakes import FakeRepository
from zaviot_pipeline.config import Settings
from zaviot_pipeline.ingest.pages import LEAD_MAX, PageInfo, PageTarget, extract_page, fetch_pages, make_lead
from zaviot_pipeline.ingest.syndication import LeadRow, find_syndicated
from zaviot_pipeline.stages.ingest import read_pages

FIX = Path(__file__).parent / "fixtures" / "pages"
META: dict[str, dict[str, str]] = json.loads((FIX / "pages.json").read_text())
NOW = dt.datetime(2026, 12, 3, 17, 0, tzinfo=dt.UTC)


def page(slug: str) -> PageInfo:
    html = gzip.decompress((FIX / f"{slug}.html.gz").read_bytes()).decode()
    return extract_page(html, META[slug]["url"], META[slug]["title"])


@pytest.mark.parametrize(
    "slug",
    ["globes", "haaretz", "hidabroot", "i24news", "kikar", "maariv", "srugim", "themarker", "walla", "ynet"],
)
def test_article_pages_give_a_lead(slug: str) -> None:
    p = page(slug)
    assert p.ok
    assert p.lead is not None
    assert 150 <= len(p.lead) <= LEAD_MAX + 1
    assert META[slug]["title"][:30] not in p.lead  # the headline is not repeated
    assert p.lead[:40] not in p.lead[40:]  # nor the standfirst


def test_paywall_flag_from_json_ld() -> None:
    assert {s: page(s).paywalled for s in ("haaretz", "themarker", "globes", "ynet", "maariv")} == {
        "haaretz": True,
        "themarker": True,
        "globes": True,
        "ynet": False,
        "maariv": None,  # no JSON-LD flag
    }


def test_images_skip_placeholders() -> None:
    assert page("ynet").image_url is None  # ynet's "big_defual_image" placeholder
    walla = page("walla").image_url
    assert walla is not None
    assert walla.startswith("https://img.wcdn.co.il/")


def test_bot_wall_is_not_an_article() -> None:
    p = page("n12")  # mako answers 200 with a CAPTCHA page to datacenter IPs
    assert not p.ok
    assert p.lead is None


def test_make_lead() -> None:
    body = "כותרת הכתבה\n" + "משפט ראשון של הכתבה. " * 80
    lead = make_lead("כותרת הכתבה", "גלובס", body)  # site name as description: ignored
    assert lead is not None
    assert lead.startswith("משפט ראשון")
    assert lead.endswith(".")  # cut at a sentence end
    assert len(lead) <= LEAD_MAX
    both = make_lead("כותרת", "תקציר ארוך מספיק כדי להיחשב כפתיח של הכתבה", "גוף הכתבה מתחיל כאן, במשפט מלא.")
    assert both == "תקציר ארוך מספיק כדי להיחשב כפתיח של הכתבה גוף הכתבה מתחיל כאן, במשפט מלא."
    assert make_lead("כותרת", None, "") is None


def test_make_lead_drops_page_furniture() -> None:
    title = 'הרב ירון אשכנזי במקבץ שו"תים בנושא כוונה בתפילה'
    first = "הליכה באמצע תפילת שמונה עשרה: מקבץ שאלות ותשובות קצרות מהרב"
    body = "\n".join(  # hidabroot: section, headline, standfirst, byline, date, then the text
        [
            "הלכה ומצוות",
            title,
            first,
            "- הרב ירון אשכנזילמעקב",
            '- כ"ג כסלו התשפ"ז||',
            "אדם שהתעטש באמצע תפילה, האם רשאי?",
        ]
    )
    assert make_lead(title, first, body) == f"{first} אדם שהתעטש באמצע תפילה, האם רשאי?"
    # themarker: the standfirst again after a "טוען..." line, and a doubled teaser
    body = "גוף הכתבה מתחיל כאן, במשפט מלא.\nטוען...\n" + first + "\nבלעדי: כותרת אחרתבלעדי: כותרת אחרת"
    assert make_lead("כותרת", first, body) == f"{first} גוף הכתבה מתחיל כאן, במשפט מלא."
    # i24news: og:description cut with "…", the body has it in full; a photo credit line
    full = first + " • ופרט נוסף שהקטע המקוצר לא הכיל בכלל"
    body = f"{full}\nמייקל קיין, ארכיון צילום: Joel Ryan/AP\nגוף הכתבה מתחיל כאן, במשפט מלא."
    assert make_lead("כותרת", first[:40] + "…", body) == f"{full} גוף הכתבה מתחיל כאן, במשפט מלא."
    # walla: og:description is a template around the headline, and the body ends with date and byline
    title = "רוכב אופנוע נפצע בינוני בתאונת דרכים בתל אביב"
    tail = f"02.12.2026 /  17:25\n{title}\nאבי סולומון02/12/2026 - 17:25"
    body = f"רוכב אופנוע כבן 40 נפצע היום מרכב בתל אביב.\n{tail}"
    assert (
        make_lead(title, f"מבזק חדשות: {title} עכשיו בוואלה חדשות", body)
        == "רוכב אופנוע כבן 40 נפצע היום מרכב בתל אביב."
    )


def target(i: int, host: str = "blocked.co.il") -> PageTarget:
    return PageTarget(f"{host[0]}{i}", f"https://{host}/a/{i}", "כותרת", "s", NOW)


@respx.mock
def test_blocked_host_is_left_alone_for_the_rest_of_the_run() -> None:
    route = respx.get(url__startswith="https://blocked.co.il/").mock(return_value=httpx.Response(403))
    respx.get("https://open.co.il/a/0").mock(return_value=httpx.Response(200, text="<html>short</html>"))
    out = asyncio.run(fetch_pages([*(target(i) for i in range(6)), target(0, "open.co.il")], per_host=1))
    assert route.call_count == 3  # then the host is skipped; those articles wait for a later run
    assert sorted(out) == ["b0", "b1", "b2", "o0"]
    assert all(not i.ok for i in out.values())


@respx.mock
def test_a_success_does_not_reset_the_block_count() -> None:
    codes = iter([403, 200, 403, 200, 403, 200, 200])
    route = respx.get(url__startswith="https://blocked.co.il/").mock(
        side_effect=lambda _req: httpx.Response(next(codes), text="<html>short</html>")
    )
    out = asyncio.run(fetch_pages([target(i) for i in range(7)], per_host=1))
    assert route.call_count == 5  # 3 blocks in the run, then the host is skipped
    assert len(out) == 5


@respx.mock
def test_transient_errors_and_the_budget_leave_pages_for_the_next_run() -> None:
    respx.get("https://busy.co.il/a/0").mock(return_value=httpx.Response(429))
    respx.get("https://busy.co.il/a/1").mock(return_value=httpx.Response(503))
    respx.get("https://busy.co.il/a/2").mock(side_effect=RuntimeError("boom"))  # never stops the run
    out = asyncio.run(fetch_pages([target(i, "busy.co.il") for i in range(3)]))
    assert list(out) == ["b2"]  # 429 / 503 not marked as tried
    assert out["b2"].error == "RuntimeError: boom"
    # less than a whole timeout left in the budget: not started, so not lost
    assert asyncio.run(fetch_pages([target(0, "busy.co.il")], timeout_s=10, budget_s=15)) == {}


def test_lead_cut_never_passes_the_limit() -> None:
    lead = make_lead("כותרת", None, "".join(map(str, range(1200))))  # no space to cut at
    assert lead is not None
    assert len(lead) == LEAD_MAX


# ------------------------------------------------------------------ syndication
WIRE = " ".join(f"מילה{i}" for i in range(80))


def lead(aid: str, src: str, text: str, minutes: int) -> LeadRow:
    return LeadRow(aid, src, text, NOW + dt.timedelta(minutes=minutes))


def test_syndicated_copy_points_at_the_earliest_other_outlet() -> None:
    recent = [lead("orig", "walla", WIRE, 0), lead("same-outlet", "maariv", WIRE + " סוף", -5)]
    new = [
        lead("copy", "maariv", WIRE + " עוד משפט", 30),
        lead("own", "ynet", " ".join(f"אחר{i}" for i in range(80)), 30),
        lead("short", "kan", "קצר מדי", 30),
    ]
    assert find_syndicated(new, recent) == {"copy": "orig"}  # not its own outlet's earlier row


def test_an_original_read_after_its_copy_still_marks_the_copy() -> None:
    recent = [lead("copy", "maariv", WIRE, 30)]  # read in an earlier run
    assert find_syndicated([lead("orig", "walla", WIRE, 0)], recent) == {"copy": "orig"}


def test_stage_reads_pages_and_marks_copies() -> None:
    repo = FakeRepository()
    repo.now = NOW
    for aid, src, url in [
        ("x1", "walla", "https://walla.co.il/1"),
        ("x2", "maariv", "https://maariv.co.il/2"),
    ]:
        repo.articles[aid] = {
            "id": aid,
            "url": url,
            "title": "כותרת",
            "source_id": src,
            "image_url": None,
            "published_at": NOW + dt.timedelta(minutes=int(aid[1])),
            "ingested_at": NOW,
        }

    async def pages(ts: list[PageTarget]) -> dict[str, PageInfo]:
        return {t.article_id: PageInfo(True, lead=WIRE, image_url="https://img/1.jpg") for t in ts}

    counts = read_pages(repo, Settings(), NOW, pages)  # type: ignore[arg-type]
    assert counts["pages_read"] == counts["leads"] == 2
    assert counts["syndicated"] == 1
    assert repo.articles["x2"]["syndicated_of_id"] == "x1"
    assert repo.articles["x1"]["image_url"] == "https://img/1.jpg"
    assert read_pages(repo, Settings(), NOW, pages)["pages_read"] == 0  # each page once  # type: ignore[arg-type]
