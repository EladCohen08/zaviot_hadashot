"""Google News sitemaps -> `Item`s. A news sitemap lists every article an outlet published in the last two
days with its title and publication time (developers.google.com/search/docs/crawling-indexing/sitemaps/
news-sitemap), where the outlet's RSS feed often carries only its last 10-30 items.

Namespace prefixes vary (`news:`, `n:`, none), bodies may be gzipped, and some outlets put a bare `&` in a
title, so matching is by local tag name, with one retry after escaping bare ampersands."""

from __future__ import annotations

import datetime as dt
import gzip
import re
import xml.etree.ElementTree as ET

from zaviot_pipeline.ingest.models import Feed, FeedParseError, Item
from zaviot_pipeline.ingest.urls import canonical_url
from zaviot_pipeline.text import clean_text

_BARE_AMP = re.compile(rb"&(?!(?:amp|lt|gt|apos|quot);|#\d+;|#x[0-9a-fA-F]+;)")


class SitemapParseError(FeedParseError):
    """The body is not a news sitemap."""


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _parse_time(raw: str | None) -> dt.datetime | None:
    """W3C datetime: `2026-12-03`, `2026-12-03T16:44:00+02:00`, `...Z`, with or without seconds/fraction."""
    if not raw:
        return None
    s = raw.strip().replace("Z", "+00:00")
    try:
        t = dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    if t.tzinfo is None:  # a date or a naive time: the spec requires a zone, Israeli outlets mean local time
        t = t.replace(tzinfo=dt.timezone(dt.timedelta(hours=2)))
    return t.astimezone(dt.UTC)


def _root(body: bytes) -> ET.Element:
    if body[:2] == b"\x1f\x8b":
        body = gzip.decompress(body)
    try:
        return ET.fromstring(body)
    except ET.ParseError:
        try:
            return ET.fromstring(_BARE_AMP.sub(b"&amp;", body))
        except ET.ParseError as e:
            raise SitemapParseError(f"not XML: {e}"[:300]) from e


def parse_sitemap(feed: Feed, body: bytes) -> list[Item]:
    """Entries with a <news:title> and a <loc>; plain sitemap entries (no title) are skipped."""
    root = _root(body)
    if _local(root.tag) != "urlset":
        raise SitemapParseError(f"not a urlset sitemap (root <{_local(root.tag)}>)")
    items: list[Item] = []
    for url_el in root:
        if _local(url_el.tag) != "url":
            continue
        loc = title = published = image = None
        for child in url_el:  # <loc> is a direct child; <image:loc> sits inside <image:image>
            name = _local(child.tag)
            if name == "loc":
                loc = (child.text or "").strip()
            elif name == "image" and image is None:
                image = next((s.text.strip() for s in child if _local(s.tag) == "loc" and s.text), None)
        for news in (c for c in url_el if _local(c.tag) == "news"):  # not <image:title>
            for el in news.iter():
                name = _local(el.tag)
                if name == "title" and title is None:
                    title = el.text
                elif name == "publication_date" and published is None:
                    published = el.text
        url = canonical_url(loc or "")
        title_text = clean_text(title)
        if not url or not title_text:
            continue
        items.append(
            Item(
                url=url,
                title=title_text,
                description=None,
                image_url=canonical_url(image) if image else None,
                published_at=_parse_time(published),
                kind=feed.kind,
                topic=None,
                source_id=feed.source_id,
                feed_id=feed.id,
            )
        )
    return items
