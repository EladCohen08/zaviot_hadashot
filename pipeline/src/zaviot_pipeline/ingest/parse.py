"""Feed bytes -> cleaned `Item`s. feedparser handles encodings (windows-1255) and most broken XML; the
Israeli-feed quirks it doesn't handle are fixed here."""

from __future__ import annotations

import calendar
import datetime as dt
import re
from typing import Any

import feedparser

from zaviot_pipeline.ingest.models import Feed, FeedParseError, FeedType, Item, SourceRef, Topic
from zaviot_pipeline.ingest.sitemap import parse_sitemap
from zaviot_pipeline.ingest.urls import canonical_url, domain_of
from zaviot_pipeline.text import clean_text

# A bare `&` (TheMarker, some Maariv items) makes strict XML parsers stop at the first bad item.
_BARE_AMP = re.compile(rb"&(?!(?:amp|lt|gt|apos|quot|nbsp);|#\d+;|#x[0-9a-fA-F]+;)")
_IMG_SRC = re.compile(r"""<img[^>]+src\s*=\s*['"]([^'"]+)['"]""", re.I)
_PLACEHOLDER_IMG = re.compile(r"wallabust\.png|mivzakim_share\.png", re.I)
_DESC_MAX = 2000

# Google News topic feeds -> our taxonomy (NATION is everything domestic: no topic).
_GOOGLE_TOPIC = {
    "WORLD": Topic.WORLD,
    "BUSINESS": Topic.ECONOMY,
    "TECHNOLOGY": Topic.TECH,
    "SCIENCE": Topic.TECH,
    "SPORTS": Topic.SPORTS,
    "HEALTH": Topic.HEALTH,
    "ENTERTAINMENT": Topic.SOCIETY,
}

# Content-farm "sources" that show up in Google News for Hebrew queries (from the TS scraper).
SPAM_SOURCES = (
    "vietnam.vn",
    "mix-vale",
    "sortir",
    "konrad",
    "kyiv1",
    "euromix",
    "portugal news",
    "iustitiabg",
    "indeksonline",
    "aeroflap",
    "britishtheatre",
    "globenewswire",
    "yogonet",
    "world council",
    "pressreader",
)


def _parse(body: bytes) -> Any:
    parsed = feedparser.parse(body)
    if parsed.get("bozo") and not parsed.get("entries"):
        parsed = feedparser.parse(_BARE_AMP.sub(b"&amp;", body))
    if parsed.get("bozo") and not parsed.get("entries"):
        raise FeedParseError(f"not a feed: {parsed.get('bozo_exception')!r}"[:300])
    return parsed


def _time(entry: Any) -> dt.datetime | None:
    for key in ("published_parsed", "updated_parsed"):
        t = entry.get(key)
        if t:
            return dt.datetime.fromtimestamp(calendar.timegm(t), tz=dt.UTC)
    return None


def _image(entry: Any, raw_description: str) -> str | None:
    candidates: list[str] = []
    for key in ("media_content", "media_thumbnail"):
        candidates += [m.get("url", "") for m in entry.get(key) or []]
    candidates += [
        link.get("href", "")
        for link in entry.get("links") or []
        if link.get("rel") == "enclosure" and str(link.get("type", "image")).startswith("image")
    ]
    if m := _IMG_SRC.search(raw_description):
        candidates.append(m.group(1))
    for c in candidates:
        url = canonical_url(c.replace("&amp;", "&")) if c else None
        if url and not _PLACEHOLDER_IMG.search(url):
            return url
    return None


def _google_topic(feed_url: str) -> Topic | None:
    m = re.search(r"/topic/([A-Z]+)", feed_url)
    return _GOOGLE_TOPIC.get(m.group(1)) if m else None


def _google_source(entry: Any, title: str) -> tuple[str, SourceRef | None]:
    """'Headline - YNET' + <source url="https://www.ynet.co.il">YNET</source> -> ('Headline', ref)."""
    src = entry.get("source") or {}
    name = clean_text(src.get("title")) or None
    if name is None and " - " in title:
        name = title.rsplit(" - ", 1)[1].strip()
    if name and title.endswith(f" - {name}"):
        title = title[: -len(name) - 3].strip()
    if not name:
        return title, None
    return title, SourceRef(name=name, domain=domain_of(src.get("href")))


def parse_feed(feed: Feed, body: bytes) -> list[Item]:
    """Parse one feed body. Entries without a title or link are dropped; nothing else is filtered here."""
    parsed = _parse(body)
    topic = _google_topic(feed.url) if feed.type is FeedType.GOOGLE_NEWS else None
    items: list[Item] = []
    for entry in parsed.get("entries", []):
        title = clean_text(entry.get("title"))
        url = canonical_url(entry.get("link") or entry.get("id") or "")
        if not title or not url:
            continue
        raw_desc = entry.get("summary") or ""
        ref: SourceRef | None = None
        description: str | None
        if feed.type is FeedType.GOOGLE_NEWS:
            title, ref = _google_source(entry, title)
            if feed.source_id is not None:  # a `site:` search for one outlet: the feed names the outlet
                ref = None
            elif ref is None or any(s in ref.name.lower() for s in SPAM_SOURCES):
                continue
            description = None  # Google's description is a list of related headlines, not a lede
        else:
            description = clean_text(raw_desc)[:_DESC_MAX] or None
        items.append(
            Item(
                url=url,
                title=title,
                description=description,
                image_url=_image(entry, raw_desc),
                published_at=_time(entry),
                kind=feed.kind,
                topic=topic,
                source_id=feed.source_id,
                source_ref=ref,
                feed_id=feed.id,
            )
        )
    return items


def parse_body(feed: Feed, body: bytes) -> list[Item]:
    """Any feed body -> items: a news sitemap or an RSS/Atom feed (Google News included)."""
    if feed.type is FeedType.SITEMAP:
        return parse_sitemap(feed, body)
    return parse_feed(feed, body)


__all__ = ["SPAM_SOURCES", "FeedParseError", "parse_body", "parse_feed"]
