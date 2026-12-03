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
from zaviot_pipeline.ingest.urls import is_google_news
from zaviot_pipeline.text import is_junk, title_key

_FUTURE_SLACK = dt.timedelta(minutes=15)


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
        # Curated outlets win: legacy rows can share their domain ("Crawl Discovery" on ynet.co.il).
        for r in sorted(self.rows, key=lambda r: (not r.curated, r.slug)):
            self._index(r)
        self.created: list[SourceRow] = []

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
    out: list[Item] = []
    for it in ordered:
        if is_junk(it.title):
            dropped["junk"] += 1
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
        key = (it.source_id, title_key(it.title))
        if it.url in seen_url or key in seen_title:
            dropped["duplicate_in_batch"] += 1
            continue
        seen_url.add(it.url)
        seen_title.add(key)
        out.append(it)
    return Prepared(out, dropped)
