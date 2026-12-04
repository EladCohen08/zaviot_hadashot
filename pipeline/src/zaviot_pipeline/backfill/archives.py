"""Outlets' own sitemap archives -> candidate article URLs with a date hint.

Measured per outlet on 2026-12-04 (scratch notes `backfill-sources-notes.md`). Each archive is a list of
sitemap files; numbered files are walked from the newest towards older ones until a file reaches back past the
backfill's first day. A `<lastmod>` is either the publish time (`hint="published"`) or the last edit
(`hint="modified"`: the article was published that day or before). The page's own publish time always decides
the day; the hint only picks which pages to read for a day."""

from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import logging
import re
import time
import xml.etree.ElementTree as ET
from collections.abc import Callable, Iterator, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import httpx

from zaviot_pipeline.ingest.fetch import USER_AGENT
from zaviot_pipeline.ingest.pages import ISRAEL
from zaviot_pipeline.ingest.urls import canonical_url
from zaviot_pipeline.text import clean_text

log = logging.getLogger(__name__)

Hint = Literal["published", "modified"]
# Calcalist and 13tv refuse the pipeline's browser-like User-Agent from a datacenter but answer a bot that
# names itself.
BOT_USER_AGENT = "Mozilla/5.0 (compatible; ZaviotBot/1.0; +https://zaviot.vercel.app)"
MODIFIED_SLACK_DAYS = 7  # an article whose lastmod is an edit is looked for up to a week after the edit day
_MAX_BYTES = 64 * 1024 * 1024
_BARE_AMP = re.compile(rb"&(?!(?:amp|lt|gt|apos|quot);|#\d+;|#x[0-9a-fA-F]+;)")
_URL_DATE = re.compile(r"/(20\d\d-\d\d-\d\d)/")
_RELATIVE = re.compile(r"/by_period/")


class SitemapError(RuntimeError):
    """A sitemap file kept failing (not missing, not blocked)."""


@dataclass(frozen=True, slots=True)
class Entry:
    """One article URL from an archive."""

    slug: str  # source.slug
    url: str
    day: dt.date  # Israel day of the hint
    at: dt.datetime | None  # hint time (UTC) when it has a time and is the publish time
    hint: Hint
    title: str | None = None  # <image:title> / <news:title> where the archive has one


@dataclass(frozen=True, slots=True)
class Archive:
    slug: str
    domain: str  # URLs off this domain are dropped (ynet's archive lists icar.co.il too)
    template: str  # `{n}` = file number, `{yyyymm}` / `{yyyy}` = month / year files, else one fixed file
    hint: Hint = "published"
    newest: int = 1  # measured newest file number; newer ones are probed for
    older: Literal[-1, 1] = -1  # -1: lower numbers are older; 1: higher numbers are older (ynet's pages)
    path_prefixes: tuple[str, ...] = ()  # keep only these URL paths (mako: news, not TV shows)
    path_excludes: tuple[str, ...] = ()  # drop URLs whose path has one of these (pages always 403)
    url_date: bool = False  # the URL carries the publish date (/2026-10-01/): a better hint than lastmod
    max_files: int = 40
    user_agent: str | None = None  # instead of the pipeline's, for sitemaps and pages


W = "https://www.walla.co.il/sitemap/"
ARCHIVES: tuple[Archive, ...] = (
    # ynet/calcalist: `by_period/<from days ago>/<to days ago>/<page>`; 7/365 leaves out the last 7 days
    Archive("ynet", "ynet.co.il", "https://www.ynet.co.il/api/google_site_map_by_period/0/7/{n}",
            hint="modified", older=1, max_files=10),
    Archive("calcalist", "calcalist.co.il",
            "https://www.calcalist.co.il/api/google_site_map_by_period/0/7/{n}", hint="modified", older=1,
            max_files=10, user_agent=BOT_USER_AGENT),
    Archive("ynet", "ynet.co.il", "https://www.ynet.co.il/api/google_site_map_by_period/7/365/{n}",
            hint="modified", older=1, max_files=60),
    Archive("calcalist", "calcalist.co.il",
            "https://www.calcalist.co.il/api/google_site_map_by_period/7/365/{n}", hint="modified", older=1,
            user_agent=BOT_USER_AGENT),
    *(
        Archive("walla", "walla.co.il", f"{W}{section}/{{n}}-history.xml", newest=newest)
        for section, newest in (("news", 19), ("entertainment", 2), ("celebs", 1), ("tech", 1),
                                ("healthy", 1), ("home-design", 1), ("travel", 1), ("sheva", 1))
    ),
    Archive("kipa", "kipa.co.il", "https://www.kipa.co.il/sitemaps/sitemap_articles_{yyyy}.xml"),
    Archive("kikar", "kikar.co.il", "https://www.kikar.co.il/sitemap/articles/{n}", newest=159),
    Archive("srugim", "srugim.co.il", "https://www.srugim.co.il/sitemap/articles/{n}", newest=108),
    Archive("i24news", "i24news.co.il", "https://www.i24news.co.il/sitemap/articles/{n}", newest=16),
    Archive("maariv", "maariv.co.il", "https://www.maariv.co.il/SitemapFiles/SiteMap_Articles_{n}.xml",
            newest=60),
    Archive("n12", "mako.co.il", "https://www.mako.co.il/SiteMap/mako_general/{n}.xml.gz", newest=60,
            path_prefixes=("/news-",)),
    Archive("reshet-13", "13tv.co.il",
            "https://13tv.co.il/Services/sitemapGenerator/xmls/item-sitemap{n}.xml", hint="modified",
            newest=211, path_prefixes=("/item/news/",), user_agent=BOT_USER_AGENT),
    Archive("jdn", "jdn.co.il", "https://www.jdn.co.il/post-sitemap{n}.xml", newest=113),
    Archive("hidabroot", "hidabroot.org", "https://www.hidabroot.org/article-sitemap{n}.xml", newest=149),
    Archive("news1", "news1.co.il", "https://www.news1.co.il/sitemaps/sitemap-1.xml", hint="modified"),
    Archive("one", "one.co.il", "https://www.one.co.il/sitemap-articles.xml"),
    Archive("mida", "mida.org.il", "https://mida.org.il/post-sitemap{n}.xml", newest=11),
    Archive("hamakom", "ha-makom.co.il", "https://www.ha-makom.co.il/post-sitemap{n}.xml", hint="modified",
            newest=7),
    # haaretz/themarker answer 403 for subscriber (`/.premium/`) pages: no title to store, so not listed
    Archive("haaretz", "haaretz.co.il", "https://www.haaretz.co.il/sitemap-{yyyymm}.xml", url_date=True,
            path_excludes=("/.premium",)),
    Archive("themarker", "themarker.com", "https://www.themarker.com/sitemap-{yyyymm}.xml", url_date=True,
            path_excludes=("/.premium",)),
)  # fmt: skip


def israel_day(t: dt.datetime) -> dt.date:
    return t.astimezone(ISRAEL).date()


def day_bounds(day: dt.date) -> tuple[dt.datetime, dt.datetime]:
    """[start, end) of an Israel calendar day, in UTC."""
    start = dt.datetime.combine(day, dt.time(), ISRAEL)
    end = dt.datetime.combine(day + dt.timedelta(days=1), dt.time(), ISRAEL)
    return start.astimezone(dt.UTC), end.astimezone(dt.UTC)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _lastmod(raw: str | None) -> tuple[dt.date, dt.datetime | None] | None:
    """(Israel day, UTC time or None for a bare date)."""
    s = (raw or "").strip().replace("Z", "+00:00")
    if not s:
        return None
    try:
        if len(s) == 10:
            return dt.date.fromisoformat(s), None
        t = dt.datetime.fromisoformat(s)
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=ISRAEL)
    return israel_day(t), t.astimezone(dt.UTC)


def parse_urlset(body: bytes, archive: Archive) -> list[Entry]:
    """A sitemap `<urlset>` -> entries of `archive`'s outlet (no hint date = skipped)."""
    if body[:2] == b"\x1f\x8b":
        body = gzip.decompress(body)
    try:
        root = ET.fromstring(body)
    except ET.ParseError:
        root = ET.fromstring(_BARE_AMP.sub(b"&amp;", body))
    out: list[Entry] = []
    for url_el in root:
        if _local(url_el.tag) != "url":
            continue
        loc = lastmod = title = None
        for el in url_el.iter():
            name = _local(el.tag)
            if name == "loc" and loc is None:
                loc = el.text
            elif name in ("lastmod", "publication_date") and lastmod is None:
                lastmod = el.text
            elif name == "title" and title is None and el.text:
                title = el.text
        url = canonical_url(loc or "")
        if not url:
            continue
        parts = urlsplit(url)
        host = parts.hostname or ""
        if not (host == archive.domain or host.endswith("." + archive.domain)):
            continue
        if archive.path_prefixes and not parts.path.startswith(archive.path_prefixes):
            continue
        if any(x in parts.path for x in archive.path_excludes):
            continue
        hint = archive.hint
        parsed = _lastmod(lastmod)
        if archive.url_date and (m := _URL_DATE.search(parts.path)):
            day = dt.date.fromisoformat(m.group(1))
            # the lastmod time stands for the publish time only on the day the URL names
            parsed = (day, parsed[1] if parsed and parsed[0] == day else None)
            hint = "published"
        if parsed is None:
            continue
        day, at = parsed
        out.append(
            Entry(
                archive.slug, url, day, at if hint == "published" else None, hint, clean_text(title) or None
            )
        )
    return out


Getter = Callable[..., bytes | None]  # (URL, user_agent=None) -> body, None when the file does not exist


@dataclass
class SitemapGetter:
    """GET a sitemap file once (cached on disk), at most one request a second per host."""

    cache_dir: Path
    timeout_s: float = 60.0
    _client: httpx.Client = field(init=False)
    _last: dict[str, float] = field(default_factory=dict[str, float])

    def __post_init__(self) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._client = httpx.Client(
            timeout=httpx.Timeout(self.timeout_s),
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT, "Accept-Language": "he-IL,he;q=0.9,en;q=0.5"},
        )

    def close(self) -> None:
        self._client.close()

    def __call__(self, url: str, user_agent: str | None = None) -> bytes | None:
        key = url
        if _RELATIVE.search(url):  # "the last 7 days": another file tomorrow
            key += "@" + dt.date.today().isoformat()
        path = self.cache_dir / (hashlib.sha1(key.encode()).hexdigest() + ".xml")
        if path.exists():
            return path.read_bytes()
        host = urlsplit(url).hostname or ""
        for attempt in range(3):
            wait = self._last.get(host, 0.0) + 1.0 - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._last[host] = time.monotonic()
            try:
                headers = {"User-Agent": user_agent} if user_agent else None
                with self._client.stream("GET", url, headers=headers) as r:
                    if r.status_code in (400, 404, 410):
                        return None
                    if r.status_code in (401, 403):
                        log.warning("sitemap %s: HTTP %d (blocked); skipped", url, r.status_code)
                        return None
                    if r.status_code != 200:
                        raise httpx.HTTPStatusError(f"HTTP {r.status_code}", request=r.request, response=r)
                    body = bytearray()
                    for chunk in r.iter_bytes():
                        body += chunk
                        if len(body) > _MAX_BYTES:
                            raise ValueError(f"{url}: over {_MAX_BYTES} bytes")
            except httpx.HTTPError as e:
                log.warning("sitemap %s: %s (attempt %d)", url, e, attempt + 1)
                time.sleep(5 * (attempt + 1))
                continue
            data = bytes(body)
            if b"<urlset" not in data[:4000] and data[:2] != b"\x1f\x8b":
                log.warning("sitemap %s: not a urlset (bot wall?); skipped", url)
                return None
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
            return data
        # not "missing": a walk would stop here and the days behind it would be done without these files
        raise SitemapError(f"sitemap {url}: failed 3 times; rerun later")


def _months(first: dt.date, last: dt.date) -> Iterator[dt.date]:
    m = first.replace(day=1)
    while m <= last:
        yield m
        m = (m + dt.timedelta(days=32)).replace(day=1)


def _exists(get: Getter, url: str, user_agent: str | None) -> bool:
    """A probe for a newer file: some outlets answer 503, not 404, for one that doesn't exist yet."""
    try:
        return get(url, user_agent=user_agent) is not None
    except SitemapError:
        return False


def archive_entries(archive: Archive, get: Getter, first: dt.date, last: dt.date) -> list[Entry]:
    """Every entry of `archive` whose hint day may fall in [first, last + slack]."""
    slack = dt.timedelta(days=MODIFIED_SLACK_DAYS if archive.hint == "modified" else 0)
    until = last + slack + dt.timedelta(days=1)
    t = archive.template

    def keep(es: Sequence[Entry]) -> list[Entry]:
        return [e for e in es if first <= e.day <= until]

    def one(url: str) -> list[Entry] | None:
        """None: the file is missing or blocked."""
        body = get(url, user_agent=archive.user_agent)
        if body is None:
            return None
        try:
            return parse_urlset(body, archive)
        except ET.ParseError as e:
            log.warning("sitemap %s: not XML (%s); skipped", url, e)
            return []

    if "{yyyymm}" in t:
        return keep(
            [e for m in _months(first, until) for e in one(t.format(yyyymm=m.strftime("%Y%m"))) or []]
        )
    if "{yyyy}" in t:
        return keep([e for y in range(first.year, until.year + 1) for e in one(t.format(yyyy=y)) or []])
    if "{n}" not in t:
        return keep(one(t) or [])
    # numbered: find the newest file (new ones appear as the outlet publishes), then walk to older files
    n = archive.newest
    if archive.older == -1:
        while n < archive.newest + 5 and _exists(get, t.format(n=n + 1), archive.user_agent):
            n += 1
    out: list[Entry] = []
    for k in range(archive.max_files + 1):
        if k == archive.max_files:
            log.error("archive %s: stopped after %d files before reaching %s", t, k, first)
            break
        if n < 1:
            break
        es = one(t.format(n=n))
        if es is None or (not es and archive.older == 1):
            break  # missing or blocked (older files won't answer either), or past the last page
        out += keep(es)
        n += archive.older
        if not es:
            continue  # an empty newest file
        days = sorted(e.day for e in es)
        # most of this file is before the first day: older files are older still. Not the oldest entry: a
        # file of new articles can list a few old ones edited lately.
        if days[len(days) // 5] < first - dt.timedelta(days=1):
            break
    return out


def list_entries(
    get: Getter, first: dt.date, last: dt.date, archives: Sequence[Archive] = ARCHIVES
) -> list[Entry]:
    """Entries of every archive, one per URL (the first archive listing it wins)."""
    seen: set[str] = set()
    out: list[Entry] = []
    for a in archives:
        es = archive_entries(a, get, first, last)
        log.info("archive %s %s: %d entries", a.slug, a.template, len(es))
        for e in es:
            if e.url not in seen:
                seen.add(e.url)
                out.append(e)
    return out
