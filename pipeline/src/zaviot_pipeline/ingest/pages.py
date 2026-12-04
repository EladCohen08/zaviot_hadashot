"""One GET per new article page -> lead (~1000 chars), og:image, paywall flag, og:title, publish time.

The lead is what story grouping and summaries can read beyond the headline: the page's standfirst
(og:description / JSON-LD description) followed by the start of the body (trafilatura, fast mode: best F1 of
the general extractors on public benchmarks, 7-58 ms on our Hebrew pages). We store the lead only, never the
full body: it keeps the database small and is all a paywalled outlet shows anyway. Bot walls (CAPTCHA pages,
403) are recorded and the host is left alone for the rest of the run; nothing is ever bypassed."""

from __future__ import annotations

import asyncio
import datetime as dt
import logging
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import trafilatura

from zaviot_pipeline.ingest.fetch import USER_AGENT
from zaviot_pipeline.ingest.urls import canonical_url, domain_of
from zaviot_pipeline.text import clean_text, collapse_ws

log = logging.getLogger(__name__)

LEAD_MAX = 1000
_HTML_MAX = 3 * 1024 * 1024
_MIN_BODY = 200  # fewer characters than this and no standfirst: not an article page
_BOT_WALL = re.compile(r"captcha|you are a bot|are you a robot|access denied|cf-chl|attention required", re.I)
_PLACEHOLDER_IMG = re.compile(r"defual|default|placeholder|logo|wallabust|mivzakim_share", re.I)
_FREE = re.compile(r'"isAccessibleForFree"\s*:\s*"?(true|false)', re.I)
_DATE = re.compile(r"\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{1,2}:\d{2}")
_MIN_PARA = 25  # shorter body lines are furniture (section name, byline, "טוען...")
_CAPTION = re.compile(r"צילום\s*:|\(צילום|קרדיט\s*:")
_ELLIPSIS = re.compile(r"\s*(…|\.\.\.)$")
_SENTENCE_END = re.compile(r"[.!?…:](?=\s)")
BOT_WALL = "bot wall"
_BLOCK_AFTER = 3  # bot walls / 403s from one host in one run before the host is skipped
ISRAEL = ZoneInfo("Asia/Jerusalem")
_META = re.compile(r"<meta\b[^>]*>", re.I)
_ATTR = re.compile(r"""([\w:-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)""")
_LD_PUBLISHED = re.compile(r'"datePublished"\s*:\s*"([^"]{10,40})"')
_HEAD_MAX = 300_000  # meta tags live in <head>; never regex a whole 3 MB page


@dataclass(frozen=True, slots=True)
class PageTarget:
    article_id: str
    url: str
    title: str
    source_id: str
    at: dt.datetime  # published_at, else ingested_at


@dataclass(frozen=True, slots=True)
class PageInfo:
    """What one article page gave. `ok` False = blocked or not an article: only the attempt is stored."""

    ok: bool
    lead: str | None = None
    image_url: str | None = None
    paywalled: bool | None = None
    error: str | None = None
    title: str | None = None  # og:title (the backfill has no feed title)
    published_at: dt.datetime | None = None  # article:published_time, else JSON-LD datePublished (UTC)


def _paywalled(html: str) -> bool | None:
    """JSON-LD `isAccessibleForFree` (Google's paywall markup). Any `false` wins; unknown = None."""
    flags = {m.lower() for m in _FREE.findall(html)}
    if "false" in flags:
        return True
    return False if "true" in flags else None


def _cut(text: str, limit: int) -> str:
    """At most `limit` chars, ending at a sentence end if one is past the middle, else at a word."""
    if len(text) <= limit:
        return text
    head = text[:limit]
    ends = [m.end() for m in _SENTENCE_END.finditer(head)]
    if ends and ends[-1] > limit // 2:
        return head[: ends[-1]].strip()
    head = text[: limit - 1]  # room for the "…"
    return (head.rsplit(" ", 1)[0] if " " in head else head).strip() + "…"


def _furniture(p: str) -> bool:
    """Page furniture trafilatura keeps in the body: a section name, byline, date, photo credit, "טוען...",
    a doubled teaser."""
    half = len(p) // 2
    return (
        len(p) < _MIN_PARA
        or (len(p) < 60 and _DATE.search(p) is not None)
        or (len(p) < 150 and _CAPTION.search(p) is not None)
        or p[:half] == p[half:]
    )


def make_lead(
    title: str, standfirst: str | None, body: str | None, page_title: str | None = None
) -> str | None:
    """Standfirst then the body's first paragraphs, without the headline, the standfirst again or furniture.

    Bodies often open with the section, the headline, the standfirst, a byline and a date; one site's
    og:description is a template around the headline ("מבזק חדשות: <headline> עכשיו בוואלה")."""
    heads = [h for h in (collapse_ws(clean_text(t)) for t in (title, page_title)) if len(h) >= 10]
    first = _ELLIPSIS.sub("", clean_text(standfirst))  # i24news, n12: og:description cut with "…"
    if len(first) < 30 or any(h in first for h in heads):  # "גלובס", the headline, or a template around it
        first = ""
    seen: set[str] = set()
    paras: list[str] = []
    for raw in (body or "").split("\n"):
        p = clean_text(raw)
        if first and first[:60] in p:  # the standfirst again, maybe in full where og:description was cut
            if len(p) > len(first):
                first = p
            continue
        if _furniture(p) or p in seen or any(p in h or h[:60] in p for h in [*heads, first] if h):
            continue
        seen.add(p)
        paras.append(p)
        if sum(map(len, paras)) > LEAD_MAX:
            break
    lead = " ".join([first, *paras] if first else paras)
    return _cut(lead, LEAD_MAX) or None


def parse_published(raw: str | None) -> dt.datetime | None:
    """ISO 8601 publish time -> UTC. A time without a zone is Israel time (DST-aware); a bare date is None
    (the day alone can't place an article in a 72 h window)."""
    if not raw:
        return None
    s = raw.strip().replace("Z", "+00:00")
    if len(s) <= 10:
        return None
    try:
        t = dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=ISRAEL)
    return t.astimezone(dt.UTC)


def page_meta(html: str) -> tuple[str | None, dt.datetime | None]:
    """(og:title, publish time) from the page head."""
    head = html[:_HEAD_MAX]
    metas: dict[str, str] = {}
    for tag in _META.findall(head):
        attrs = {k.lower(): v.strip("\"'") for k, v in _ATTR.findall(tag[5:])}
        key = (attrs.get("property") or attrs.get("name") or attrs.get("itemprop") or "").lower()
        if key and "content" in attrs:
            metas.setdefault(key, attrs["content"])
    title = clean_text(metas.get("og:title")) or None
    published = parse_published(metas.get("article:published_time") or metas.get("datepublished"))
    if published is None and (m := _LD_PUBLISHED.search(head)):
        published = parse_published(m.group(1))
    return title, published


def extract_page(html: str, url: str, title: str) -> PageInfo:
    """Article HTML -> PageInfo. Never raises."""
    try:
        doc: Any = trafilatura.bare_extraction(
            html,
            url=url,
            fast=True,
            with_metadata=True,
            include_comments=False,
            include_tables=False,
        )
    except Exception as e:  # lxml on a broken page; one page never stops the run
        return PageInfo(False, error=f"extract failed: {type(e).__name__}"[:200])
    body = (getattr(doc, "text", None) or "") if doc is not None else ""
    standfirst = getattr(doc, "description", None) if doc is not None else None
    if _BOT_WALL.search(body[:400]):
        return PageInfo(False, error=BOT_WALL)
    if len(body) < _MIN_BODY and not standfirst:
        return PageInfo(False, error="not an article page")
    image = getattr(doc, "image", None) if doc is not None else None
    image_url = canonical_url(image) if image and not _PLACEHOLDER_IMG.search(image) else None
    og_title, published = page_meta(html)
    page_title = og_title or clean_text(getattr(doc, "title", None)) or None
    return PageInfo(
        True,
        lead=make_lead(title or page_title or "", standfirst, body, page_title),
        image_url=image_url,
        paywalled=_paywalled(html),
        title=page_title,
        published_at=published,
    )


async def _get(
    client: httpx.AsyncClient, url: str, user_agent: str | None = None
) -> tuple[int | None, str | None]:
    headers = {"Accept": "text/html,application/xhtml+xml"}
    if user_agent:
        headers["User-Agent"] = user_agent
    async with client.stream("GET", url, headers=headers) as r:
        if r.status_code != 200:
            return r.status_code, None
        buf = bytearray()
        async for chunk in r.aiter_bytes():
            buf += chunk
            if len(buf) > _HTML_MAX:
                break
        return 200, bytes(buf).decode(r.encoding or "utf-8", errors="replace")


async def fetch_pages(
    targets: Sequence[PageTarget],
    *,
    timeout_s: float = 10.0,
    concurrency: int = 8,
    per_host: int = 2,
    budget_s: float = 120.0,
    host_interval_s: float = 0.0,
    user_agents: Mapping[str, str] | None = None,
) -> dict[str, PageInfo]:
    """article_id -> PageInfo for the pages reached within the budget (the rest wait for the next run).
    `host_interval_s`: at least this long between two requests to one host (the backfill: 1 req/s).
    `user_agents`: domain -> User-Agent for outlets that answer an honest bot name but not the default."""
    loop = asyncio.get_running_loop()
    next_at: dict[str, float] = {}
    deadline = loop.time() + budget_s
    sem = asyncio.Semaphore(concurrency)
    hosts: dict[str, asyncio.Semaphore] = {}
    blocked: dict[str, int] = {}
    out: dict[str, PageInfo] = {}
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(timeout_s),
        follow_redirects=True,
        headers={"User-Agent": USER_AGENT, "Accept-Language": "he-IL,he;q=0.9,en;q=0.5"},
    ) as client:

        async def one(t: PageTarget) -> None:
            host = domain_of(t.url) or ""
            async with hosts.setdefault(host, asyncio.Semaphore(per_host)), sem:
                # a page starts only with its whole timeout left: one cut short by the budget is not tried
                if deadline - loop.time() < timeout_s * 2 or blocked.get(host, 0) >= _BLOCK_AFTER:
                    return  # not attempted: picked up by a later run
                if host_interval_s:
                    wait = next_at.get(host, 0.0) - loop.time()
                    next_at[host] = max(next_at.get(host, 0.0), loop.time()) + host_interval_s
                    if wait > 0:
                        await asyncio.sleep(wait)
                status: int | None = None
                try:
                    async with asyncio.timeout(timeout_s * 2):
                        status, html = await _get(client, t.url, (user_agents or {}).get(host))
                    if html is None:
                        info = PageInfo(False, error=f"HTTP {status}")
                    else:
                        info = await asyncio.to_thread(extract_page, html, t.url, t.title)
                except (TimeoutError, httpx.HTTPError) as e:
                    info = PageInfo(False, error=type(e).__name__)
                except (
                    Exception
                ) as e:  # a bad URL (httpx.InvalidURL) or the like: one page never stops the run
                    log.warning("article page %s: %s: %s", t.url, type(e).__name__, e)
                    info = PageInfo(False, error=f"{type(e).__name__}: {e}"[:200])
                if status in (401, 403, 429) or info.error == BOT_WALL:
                    blocked[host] = blocked.get(host, 0) + 1  # per run, never reset by a success
                if status == 429 or (status is not None and status >= 500):
                    return  # transient: not marked as tried, the next run reads it again
                out[t.article_id] = info

        await asyncio.gather(*(one(t) for t in targets))
    for host, n in blocked.items():
        if n >= _BLOCK_AFTER:
            log.warning(
                "article pages of %s are blocked (bot wall/403); skipped for the rest of this run", host
            )
    return out
