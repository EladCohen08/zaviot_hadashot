"""The backfill's own state on disk (SQLite): pages read (each page is read once across days and restarts),
articles it stored that the live runs must not yet treat as old (`settle`), and finished days.

An archive whose `<lastmod>` is the last edit can list a page under a later day than it was published; the
page is read when first listed and used on the day its own publish time names."""

from __future__ import annotations

import datetime as dt
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True, slots=True)
class CachedPage:
    url: str
    slug: str
    ok: bool
    title: str | None
    published_at: dt.datetime | None  # UTC: the page's time, else the archive's publish-time hint
    lead: str | None
    image_url: str | None
    paywalled: bool | None
    error: str | None


class PageCache:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.execute(
            """CREATE TABLE IF NOT EXISTS page (
                 url TEXT PRIMARY KEY, slug TEXT NOT NULL, ok INTEGER NOT NULL, title TEXT,
                 published_at REAL, lead TEXT, image_url TEXT, paywalled INTEGER, error TEXT)"""
        )
        self.db.execute("CREATE INDEX IF NOT EXISTS page_published ON page (published_at)")
        self.db.execute(
            """CREATE TABLE IF NOT EXISTS stored (
                 id TEXT PRIMARY KEY, published_at REAL NOT NULL, settled INTEGER)"""
        )
        self.db.execute("CREATE TABLE IF NOT EXISTS day (day TEXT PRIMARY KEY, counts TEXT NOT NULL)")
        self.db.commit()

    # --- articles stored, not yet settled
    def add_stored(self, rows: Iterable[tuple[str, dt.datetime]]) -> None:
        self.db.executemany(
            "INSERT OR IGNORE INTO stored VALUES (?, ?, 0)", [(i, t.timestamp()) for i, t in rows]
        )
        self.db.commit()

    def unsettled(self, before: dt.datetime | None = None) -> list[str]:
        q = "SELECT id FROM stored WHERE settled = 0"
        args: list[float] = []
        if before is not None:
            q += " AND published_at < ?"
            args.append(before.timestamp())
        return [r[0] for r in self.db.execute(q, args)]

    def mark_settled(self, ids: Iterable[str]) -> None:
        self.db.executemany("UPDATE stored SET settled = 1 WHERE id = ?", [(i,) for i in ids])
        self.db.commit()

    # --- finished days
    def done_days(self) -> dict[str, str]:
        return {r[0]: r[1] for r in self.db.execute("SELECT day, counts FROM day")}

    def mark_done(self, day: dt.date, counts: str) -> None:
        self.db.execute("INSERT OR REPLACE INTO day VALUES (?, ?)", [day.isoformat(), counts])
        self.db.commit()

    def close(self) -> None:
        self.db.close()

    def known(self, urls: Iterable[str]) -> set[str]:
        out: set[str] = set()
        batch = list(urls)
        for i in range(0, len(batch), 500):
            chunk = batch[i : i + 500]
            q = f"SELECT url FROM page WHERE url IN ({','.join('?' * len(chunk))})"
            out |= {r[0] for r in self.db.execute(q, chunk)}
        return out

    def put(self, pages: Iterable[CachedPage]) -> None:
        self.db.executemany(
            "INSERT OR REPLACE INTO page VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (
                    p.url,
                    p.slug,
                    int(p.ok),
                    p.title,
                    p.published_at.timestamp() if p.published_at else None,
                    p.lead,
                    p.image_url,
                    None if p.paywalled is None else int(p.paywalled),
                    p.error,
                )
                for p in pages
            ],
        )
        self.db.commit()

    def published_between(self, start: dt.datetime, end: dt.datetime) -> list[CachedPage]:
        """Readable pages published in [start, end), oldest first."""
        rows = self.db.execute(
            """SELECT url, slug, ok, title, published_at, lead, image_url, paywalled, error FROM page
               WHERE ok AND published_at >= ? AND published_at < ? ORDER BY published_at, url""",
            [start.timestamp(), end.timestamp()],
        ).fetchall()
        return [
            CachedPage(
                url=r[0],
                slug=r[1],
                ok=bool(r[2]),
                title=r[3],
                published_at=dt.datetime.fromtimestamp(r[4], dt.UTC) if r[4] is not None else None,
                lead=r[5],
                image_url=r[6],
                paywalled=None if r[7] is None else bool(r[7]),
                error=r[8],
            )
            for r in rows
        ]
