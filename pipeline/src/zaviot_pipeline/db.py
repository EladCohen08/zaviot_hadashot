"""Postgres implementation of `Repository`: psycopg 3, plain SQL against schema v2 (packages/db owns it).

The connection runs in autocommit mode; `transaction()` opens an explicit transaction, one per stage, so a
crash mid-stage leaves the database as it was before that stage and the next run picks the work up again.
"""

from __future__ import annotations

from collections.abc import Generator, Sequence
from contextlib import contextmanager

import psycopg
from psycopg.rows import tuple_row

from zaviot_pipeline.ingest.models import ArticleKind, Feed, FeedType, FetchResult, Item
from zaviot_pipeline.ingest.prepare import SourceRow, new_id
from zaviot_pipeline.repository import StoredArticles

GOOGLE_PREFIX = "https://news.google.com/%"
DEDUPE_WINDOW = "72 hours"


def connect(url: str) -> psycopg.Connection[tuple[object, ...]]:
    return psycopg.connect(url, autocommit=True, row_factory=tuple_row, connect_timeout=15)


class PostgresRepository:
    def __init__(self, conn: psycopg.Connection[tuple[object, ...]]) -> None:
        self.conn = conn

    @contextmanager
    def transaction(self) -> Generator[None]:
        with self.conn.transaction():
            yield

    # ------------------------------------------------------------------ ingest
    def load_feeds(self) -> list[Feed]:
        rows = self.conn.execute(
            """SELECT id, url, type::text, article_kind::text, source_id, etag, last_modified
               FROM source_feed WHERE enabled ORDER BY priority, url"""
        ).fetchall()
        return [
            Feed(
                id=str(r[0]),
                url=str(r[1]),
                type=FeedType(str(r[2])),
                kind=ArticleKind(str(r[3])),
                source_id=None if r[4] is None else str(r[4]),
                etag=None if r[5] is None else str(r[5]),
                last_modified=None if r[6] is None else str(r[6]),
            )
            for r in rows
        ]

    def load_sources(self) -> list[SourceRow]:
        rows = self.conn.execute("SELECT id, slug, name, domain, aliases, curated FROM source").fetchall()
        return [
            SourceRow(
                id=str(r[0]),
                slug=str(r[1]),
                name=str(r[2]),
                domain=None if r[3] is None else str(r[3]),
                aliases=tuple(str(a) for a in r[4]) if isinstance(r[4], list) else (),
                curated=bool(r[5]),
            )
            for r in rows
        ]

    def create_sources(self, rows: Sequence[SourceRow]) -> None:
        if not rows:
            return
        with self.conn.cursor() as cur:
            cur.executemany(
                """INSERT INTO source (id, slug, name, domain, homepage_url, curated)
                   VALUES (%s, %s, %s, %s, %s, false)""",
                [(r.id, r.slug, r.name, r.domain, f"https://{r.domain}" if r.domain else None) for r in rows],
            )

    def _ensure_temp(self) -> None:
        # Every call: a temp table created inside a transaction that later rolled back is gone.
        self.conn.execute(
            """CREATE TEMP TABLE IF NOT EXISTS incoming (
                 ord int, id text, url text, title text, description text, image_url text,
                 kind article_kind, topic topic, published_at timestamptz, source_id text
               ) ON COMMIT DELETE ROWS"""
        )

    def store_articles(self, items: Sequence[Item]) -> StoredArticles:
        """Insert new articles; skip ones already stored (same URL, or same outlet and normalised title within
        72 h); replace a stored Google News redirect link with the outlet's own link when the outlet's feed
        carries the same headline. Must run inside `transaction()`."""
        if not items:
            return StoredArticles([], 0, 0)
        self._ensure_temp()
        ids = [new_id() for _ in items]
        with self.conn.cursor() as cur:
            with cur.copy(
                "COPY incoming (ord, id, url, title, description, image_url, kind, topic, published_at, "
                "source_id) FROM STDIN"
            ) as cp:
                for n, (aid, it) in enumerate(zip(ids, items, strict=True)):
                    cp.write_row(
                        (
                            n,
                            aid,
                            it.url,
                            it.title,
                            it.description,
                            it.image_url,
                            it.kind.value,
                            it.topic.value if it.topic else None,
                            it.published_at,
                            it.source_id,
                        )
                    )
            cur.execute(
                f"""WITH pairs AS (
                      SELECT DISTINCT ON (a.id) a.id AS article_id, i.url, i.description, i.image_url
                      FROM incoming i
                      JOIN article a ON a.source_id = i.source_id AND a.title_norm = normalize_title(i.title)
                      WHERE a.url LIKE %(g)s AND i.url NOT LIKE %(g)s
                        AND a.ingested_at > now() - interval '{DEDUPE_WINDOW}'
                        AND NOT EXISTS (SELECT 1 FROM article x WHERE x.url = i.url)
                      ORDER BY a.id, i.ord),
                    cand AS (  -- one Google row per outlet URL, or the url unique index breaks
                      SELECT DISTINCT ON (url) * FROM pairs ORDER BY url, article_id)
                    UPDATE article a
                    SET url = c.url,
                        description = coalesce(a.description, c.description),
                        image_url = coalesce(a.image_url, c.image_url)
                    FROM cand c WHERE a.id = c.article_id""",
                {"g": GOOGLE_PREFIX},
            )
            upgraded = cur.rowcount
            cur.execute(
                f"""INSERT INTO article (id, url, title, title_norm, description, image_url, kind, topic,
                                         published_at, source_id)
                    SELECT i.id, i.url, i.title, normalize_title(i.title), i.description, i.image_url, i.kind,
                           i.topic, i.published_at, i.source_id
                    FROM incoming i
                    WHERE NOT EXISTS (SELECT 1 FROM article a WHERE a.url = i.url)
                      AND NOT EXISTS (
                        SELECT 1 FROM article a
                        WHERE a.source_id = i.source_id AND a.title_norm = normalize_title(i.title)
                          AND a.ingested_at > now() - interval '{DEDUPE_WINDOW}')
                    ORDER BY i.ord
                    ON CONFLICT (url) DO NOTHING
                    RETURNING id"""
            )
            new_ids = {str(r[0]) for r in cur.fetchall()}
            cur.execute("TRUNCATE incoming")
        inserted = [(aid, it) for aid, it in zip(ids, items, strict=True) if aid in new_ids]
        return StoredArticles(inserted, upgraded, len(items) - len(inserted) - upgraded)

    def record_fetches(self, results: Sequence[FetchResult]) -> None:
        with self.conn.cursor() as cur:
            cur.executemany(
                """UPDATE source_feed SET
                     last_fetched_at = now(),
                     last_ok_at = CASE WHEN %(ok)s THEN now() ELSE last_ok_at END,
                     last_error = %(error)s,
                     consecutive_failures = CASE WHEN %(ok)s THEN 0 ELSE consecutive_failures + 1 END,
                     etag = CASE WHEN %(ok)s THEN %(etag)s ELSE etag END,
                     last_modified = CASE WHEN %(ok)s THEN %(lm)s ELSE last_modified END,
                     updated_at = now()
                   WHERE id = %(id)s""",
                [
                    {"ok": r.ok, "error": r.error, "etag": r.etag, "lm": r.last_modified, "id": r.feed.id}
                    for r in results
                ],
            )

    def set_image_urls(self, urls: dict[str, str]) -> None:
        if not urls:
            return
        with self.conn.cursor() as cur:
            cur.executemany(
                "UPDATE article SET image_url = %s WHERE id = %s AND image_url IS NULL",
                [(u, aid) for aid, u in urls.items()],
            )
