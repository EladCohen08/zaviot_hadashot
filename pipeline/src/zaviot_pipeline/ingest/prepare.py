"""Between parsing and storing: drop junk and stale items, fix times, attach outlets, dedupe the batch."""

from __future__ import annotations

import datetime as dt
import hashlib
import re
import secrets
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from zaviot_pipeline.ingest.models import Item, SourceRef
from zaviot_pipeline.ingest.topics import topic_from_url
from zaviot_pipeline.ingest.urls import is_google_news
from zaviot_pipeline.text import is_junk, title_key, trigram_similarity

_FUTURE_SLACK = dt.timedelta(minutes=15)
# A Google News copy of an outlet's article often carries a slightly different headline (the page <title>, an
# edit): same outlet + trigram similarity at or above this = the same article (as db.GOOGLE_DUP_SIMILARITY).
GOOGLE_DUP_SIMILARITY = 0.6


def new_id() -> str:
    """cuid-shaped id (Prisma's default for these tables is client-side, so SQL inserts must supply one)."""
    return "c" + "".join(secrets.choice("0123456789abcdefghijklmnopqrstuvwxyz") for _ in range(24))


@dataclass(frozen=True, slots=True)
class SourceRow:
    id: str
    slug: str
    name: str
    domain: str | None
    aliases: tuple[str, ...] = ()
    curated: bool = False


class SourceDirectory:
    """Maps the outlet named on an aggregator item to a `source` row, creating uncurated rows for new ones."""

    def __init__(self, rows: Iterable[SourceRow]) -> None:
        self.rows = list(rows)
        self._by_domain: dict[str, str] = {}
        self._by_name: dict[str, str] = {}
        self._slugs = {r.slug for r in self.rows}
        self._names: dict[str, tuple[str, ...]] = {}
        # Curated outlets win: legacy rows can share their domain ("Crawl Discovery" on ynet.co.il).
        for r in sorted(self.rows, key=lambda r: (not r.curated, r.slug)):
            self._index(r)
        self.created: list[SourceRow] = []

    def names(self, source_id: str) -> tuple[str, ...]:
        """Lower-cased name, aliases and domain of an outlet (for stripping `| ynet` from titles)."""
        if (cached := self._names.get(source_id)) is None:
            row = next((r for r in self.rows if r.id == source_id), None)
            names = (row.name, *row.aliases, row.domain or "") if row else ()
            cached = self._names[source_id] = tuple(n.lower() for n in names if len(n) >= 2)
        return cached

    def _index(self, r: SourceRow) -> None:
        if r.domain:
            self._by_domain.setdefault(r.domain.lower(), r.id)
        for n in (r.name, *r.aliases):
            self._by_name.setdefault(n.strip().lower(), r.id)

    def resolve(self, ref: SourceRef) -> str:
        if ref.domain and (sid := self._by_domain.get(ref.domain)):
            return sid
        if sid := self._by_name.get(ref.name.strip().lower()):
            return sid
        return self._create(ref)

    def _create(self, ref: SourceRef) -> str:
        base = re.sub(r"[^a-z0-9]+", "-", (ref.domain or "").lower()).strip("-")
        if not base:
            base = "src-" + hashlib.sha1(ref.name.encode()).hexdigest()[:8]
        slug, n = base, 2
        while slug in self._slugs:
            slug, n = f"{base}-{n}", n + 1
        row = SourceRow(id=new_id(), slug=slug, name=ref.name.strip(), domain=ref.domain)
        self._slugs.add(slug)
        self.rows.append(row)
        self.created.append(row)
        self._index(row)
        return row.id


_SUFFIX = re.compile(r"\s+[|\-–—]\s+([^|\-–—]{2,40})$")


def strip_outlet_suffix(title: str, names: Sequence[str]) -> str:
    """`מקורבו של בנט: "..." | וואלה חדשות` -> `מקורבו של בנט: "..."` when the tail names the outlet.

    Google News items keep the page title, outlet feeds usually don't: without this the same article from both
    gets two different dedupe keys."""
    m = _SUFFIX.search(title)
    if m and any(n in m.group(1).lower() for n in names):
        return title[: m.start()].rstrip()
    return title


def _close_in_time(a: Item, b: Item) -> bool:
    """Within 12 h (or a time unknown): a daily live blog ("יום 12" vs "יום 13") is two articles."""
    if a.published_at is None or b.published_at is None:
        return True
    return abs(a.published_at - b.published_at) < dt.timedelta(hours=12)


@dataclass(frozen=True, slots=True)
class Prepared:
    items: list[Item]
    dropped: Counter[str]


def prepare(
    items: Sequence[Item], sources: SourceDirectory, *, now: dt.datetime, max_age_hours: float
) -> Prepared:
    """Keep one item per URL and per (outlet, normalised title); outlet feeds win over Google News."""
    dropped: Counter[str] = Counter()
    oldest = now - dt.timedelta(hours=max_age_hours)
    # Outlet feeds first, so their URLs (not Google's redirect links) win every tie below.
    ordered = sorted(items, key=lambda it: is_google_news(it.url))
    seen_url: set[str] = set()
    seen_title: set[tuple[str, str]] = set()
    outlet_titles: dict[str, list[Item]] = {}  # outlet-link items per source, for Google copies
    out: list[Item] = []
    for it in ordered:
        if is_junk(it.title):
            dropped["junk"] += 1
            continue
        if is_google_news(it.url) and len(title_key(it.title).split()) < 3:
            dropped["junk"] += 1  # Google `site:` hits on author and tag pages: "Live Tracker", "evyatar111"
            continue
        if it.published_at is not None:
            if it.published_at > now + _FUTURE_SLACK:
                it.published_at = None  # a wrong timezone in the feed; unknown beats wrong
            elif it.published_at < oldest:
                dropped["too_old"] += 1
                continue
        if it.source_id is None:
            if it.source_ref is None:
                dropped["no_source"] += 1
                continue
            it.source_id = sources.resolve(it.source_ref)
        it.title = strip_outlet_suffix(it.title, sources.names(it.source_id))
        key = (it.source_id, title_key(it.title))
        if it.url in seen_url or key in seen_title:
            dropped["duplicate_in_batch"] += 1
            continue
        google = is_google_news(it.url)
        if google and any(
            _close_in_time(it, o) and trigram_similarity(it.title, o.title) >= GOOGLE_DUP_SIMILARITY
            for o in outlet_titles.get(it.source_id, ())
        ):
            dropped["duplicate_in_batch"] += 1
            continue
        if not google:
            outlet_titles.setdefault(it.source_id, []).append(it)
        if it.topic is None:
            it.topic = topic_from_url(it.url)
        seen_url.add(it.url)
        seen_title.add(key)
        out.append(it)
    return Prepared(out, dropped)
