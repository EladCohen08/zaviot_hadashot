"""The few queries only the backfill needs, beside `db.PostgresRepository` (same connection)."""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence
from typing import Protocol

import psycopg

from zaviot_pipeline.ingest.models import Item


class BackfillStore(Protocol):
    def stored_urls(self, urls: Sequence[str]) -> set[str]:
        """The URLs already in `article`."""
        ...

    def same_titles(self, items: Sequence[Item]) -> set[int]:
        """Indexes of items whose outlet already has an article with the same normalised title within 36 h
        (the live pipeline stored it under another URL form)."""
        ...

    def settle(self, ids: Sequence[str]) -> None:
        """ingested_at := published_at: the row looks as if the live pipeline had stored it that day, so the
        live runs' dedupe, embed and prune treat it as old news."""
        ...

    def touch(self, ids: Sequence[str]) -> None:
        """ingested_at := now() on rows not settled yet (the live prune leaves them alone)."""
        ...

    def last_live_run(self) -> tuple[dt.datetime | None, bool]:
        """(start of the newest pipeline run, whether a run is going now)."""
        ...

    def size_bytes(self) -> int: ...


class PostgresBackfillStore:
    def __init__(self, conn: psycopg.Connection[tuple[object, ...]]) -> None:
        self.conn = conn

    def stored_urls(self, urls: Sequence[str]) -> set[str]:
        if not urls:
            return set()
        rows = self.conn.execute("SELECT url FROM article WHERE url = ANY(%s::text[])", [list(urls)])
        return {str(r[0]) for r in rows.fetchall()}

    def same_titles(self, items: Sequence[Item]) -> set[int]:
        if not items:
            return set()
        rows = self.conn.execute(
            """SELECT x.n
               FROM unnest(%s::int[], %s::text[], %s::text[], %s::timestamptz[]) AS x(n, src, title, at)
               WHERE EXISTS (
                 SELECT 1 FROM article a
                 WHERE a.source_id = x.src AND a.title_norm = normalize_title(x.title)
                   AND coalesce(a.published_at, a.ingested_at)
                       BETWEEN x.at - interval '36 hours' AND x.at + interval '36 hours')""",
            [
                list(range(len(items))),
                [it.source_id for it in items],
                [it.title for it in items],
                [it.published_at for it in items],
            ],
        ).fetchall()
        return {int(r[0]) for r in rows}  # type: ignore[arg-type]

    def settle(self, ids: Sequence[str]) -> None:
        if ids:
            self.conn.execute(
                """UPDATE article SET ingested_at = published_at
                   WHERE id = ANY(%s::text[]) AND published_at IS NOT NULL AND ingested_at > published_at""",
                [list(ids)],
            )

    def touch(self, ids: Sequence[str]) -> None:
        if ids:
            self.conn.execute(
                "UPDATE article SET ingested_at = now() WHERE id = ANY(%s::text[])", [list(ids)]
            )

    def last_live_run(self) -> tuple[dt.datetime | None, bool]:
        row = self.conn.execute(
            """SELECT max(started_at),
                      -- a run that died stays RUNNING until the next one starts: only a recent one counts
                      coalesce(bool_or(status = 'RUNNING' AND started_at > now() - interval '20 min'), false)
               FROM pipeline_run"""
        ).fetchone()
        return (row[0], bool(row[1])) if row else (None, False)  # type: ignore[return-value]

    def size_bytes(self) -> int:
        row = self.conn.execute("SELECT pg_database_size(current_database())").fetchone()
        return int(row[0]) if row else 0  # type: ignore[arg-type]
