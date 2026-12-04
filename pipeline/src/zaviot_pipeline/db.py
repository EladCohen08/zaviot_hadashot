"""Postgres implementation of `Repository`: psycopg 3, plain SQL against schema v2 (packages/db owns it).

The connection runs in autocommit mode; `transaction()` opens an explicit transaction, one per stage, so a
crash mid-stage leaves the database as it was before that stage and the next run picks the work up again.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from typing import Any, cast

import numpy as np
import numpy.typing as npt
import psycopg
from pgvector import HalfVector
from pgvector.psycopg import register_vector
from psycopg.rows import tuple_row
from psycopg.types.json import Jsonb

from zaviot_pipeline.ingest.models import ArticleKind, Feed, FeedType, FetchResult, Item, Topic
from zaviot_pipeline.ingest.pages import PageInfo, PageTarget
from zaviot_pipeline.ingest.prepare import SourceRow, new_id
from zaviot_pipeline.ingest.syndication import LeadRow
from zaviot_pipeline.repository import ClusterArticle, Membership, StoredArticles, StoryWrite
from zaviot_pipeline.summarizer import MAX_ARTICLES, TOPIC_KEY, StoryInput, SummaryArticle

GOOGLE_PREFIX = "https://news.google.com/%"
DEDUPE_WINDOW = "72 hours"
# Google News copy vs the outlet's own link: same outlet and pg_trgm similarity of the normalised titles at or
# above this (exact match for two outlet links). See prepare.GOOGLE_DUP_SIMILARITY.
GOOGLE_DUP_SIMILARITY = 0.6
# ...and published within 12 h of each other (a daily live blog, "יום 12" vs "יום 13", stays two articles).
_CLOSE_IN_TIME = (
    "(a.published_at IS NULL OR i.published_at IS NULL"
    " OR abs(extract(epoch FROM a.published_at - i.published_at)) < 43200)"
)


# pg advisory lock key shared by every pipeline run ("zaviot" in hex). Needs a direct (non-pooled) connection:
# a transaction-mode pooler (Neon's -pooler host) drops session locks between statements.
LOCK_KEY = 0x7A6176696F74

# A new summary when a story shown on the site (>= 2 outlets) has none yet, or grew or shrank by this many
# articles since its summary (regrouping can move articles out of a story too).
RESUMMARISE_GROWTH = 3


def connect(url: str) -> psycopg.Connection[tuple[object, ...]]:
    conn = psycopg.connect(url, autocommit=True, row_factory=tuple_row, connect_timeout=15)
    register_vector(conn)  # halfvec <-> pgvector.HalfVector
    return conn


def _np(v: object) -> npt.NDArray[np.float32]:
    if isinstance(v, HalfVector):
        return np.asarray(v.to_numpy(), dtype=np.float32)
    raise TypeError(f"expected a halfvec, got {type(v).__name__}")


def _half(v: npt.NDArray[np.floating]) -> HalfVector:
    return HalfVector(np.asarray(v, dtype=np.float32))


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
            """SELECT id, url, type::text, article_kind::text, source_id, etag, last_modified, priority,
                      last_ok_at, consecutive_failures, last_item_at, created_at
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
                priority=int(cast(int, r[7])),
                last_ok_at=cast(dt.datetime | None, r[8]),
                consecutive_failures=int(cast(int, r[9])),
                last_item_at=cast(dt.datetime | None, r[10]),
                created_at=cast(dt.datetime | None, r[11]),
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
                 kind article_kind, topic topic, published_at timestamptz, source_id text, feed_id text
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
                "source_id, feed_id) FROM STDIN"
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
                            it.feed_id or None,
                        )
                    )
            cur.execute(
                f"""WITH pairs AS (  -- a stored Google row and the incoming outlet link that best matches it
                      SELECT DISTINCT ON (a.id) a.id AS article_id, i.url, i.description, i.image_url,
                             (a.title_norm = normalize_title(i.title)) AS exact,
                             similarity(a.title_norm, normalize_title(i.title)) AS score
                      FROM incoming i
                      JOIN article a ON a.source_id = i.source_id
                       AND (a.title_norm = normalize_title(i.title)
                            OR (similarity(a.title_norm, normalize_title(i.title)) >= %(sim)s
                                AND {_CLOSE_IN_TIME}))
                      WHERE a.url LIKE %(g)s AND i.url NOT LIKE %(g)s
                        AND a.ingested_at > now() - interval '{DEDUPE_WINDOW}'
                        AND NOT EXISTS (SELECT 1 FROM article x WHERE x.url = i.url)
                      ORDER BY a.id, exact DESC, score DESC, i.ord),
                    cand AS (  -- one Google row per outlet URL, or the url unique index breaks
                      SELECT DISTINCT ON (url) * FROM pairs ORDER BY url, exact DESC, score DESC, article_id)
                    UPDATE article a
                    SET url = c.url,
                        description = coalesce(a.description, c.description),
                        image_url = coalesce(a.image_url, c.image_url)
                    FROM cand c WHERE a.id = c.article_id""",
                {"g": GOOGLE_PREFIX, "sim": GOOGLE_DUP_SIMILARITY},
            )
            upgraded = cur.rowcount
            cur.execute(
                f"""INSERT INTO article (id, url, title, title_norm, description, image_url, kind, topic,
                                         published_at, source_id, feed_id)
                    SELECT i.id, i.url, i.title, normalize_title(i.title), i.description, i.image_url, i.kind,
                           i.topic, i.published_at, i.source_id,
                           (SELECT f.id FROM source_feed f WHERE f.id = i.feed_id)
                    FROM incoming i
                    WHERE NOT EXISTS (SELECT 1 FROM article a WHERE a.url = i.url)
                      AND NOT EXISTS (
                        SELECT 1 FROM article a
                        WHERE a.source_id = i.source_id
                          AND (a.title_norm = normalize_title(i.title)
                               OR (i.url LIKE %(g)s AND a.url NOT LIKE %(g)s
                                   AND similarity(a.title_norm, normalize_title(i.title)) >= %(sim)s
                                   AND {_CLOSE_IN_TIME}))
                          AND a.ingested_at > now() - interval '{DEDUPE_WINDOW}')
                    ORDER BY i.ord
                    ON CONFLICT (url) DO NOTHING
                    RETURNING id""",
                {"g": GOOGLE_PREFIX, "sim": GOOGLE_DUP_SIMILARITY},
            )
            new_ids = {str(r[0]) for r in cur.fetchall()}
            cur.execute("TRUNCATE incoming")
        inserted = [(aid, it) for aid, it in zip(ids, items, strict=True) if aid in new_ids]
        return StoredArticles(inserted, upgraded, len(items) - len(inserted) - upgraded)

    def record_fetches(self, results: Sequence[FetchResult]) -> None:
        """Feed health after a fetch. Skipped feeds (run budget spent) are left as they were; a 304 keeps the
        last item count and date."""
        with self.conn.cursor() as cur:
            cur.executemany(
                """UPDATE source_feed SET
                     last_fetched_at = now(),
                     last_ok_at = CASE WHEN %(ok)s THEN now() ELSE last_ok_at END,
                     last_error = %(error)s,
                     consecutive_failures = CASE WHEN %(ok)s THEN 0 ELSE consecutive_failures + 1 END,
                     etag = CASE WHEN %(ok)s THEN %(etag)s ELSE etag END,
                     last_modified = CASE WHEN %(ok)s THEN %(lm)s ELSE last_modified END,
                     last_item_count = coalesce(%(n)s, last_item_count),
                     last_item_at = coalesce(%(newest)s, last_item_at),
                     updated_at = now()
                   WHERE id = %(id)s""",
                [
                    {
                        "ok": r.ok,
                        "error": r.error,
                        "etag": r.etag,
                        "lm": r.last_modified,
                        "n": r.item_count,
                        "newest": r.newest_item_at,
                        "id": r.feed.id,
                    }
                    for r in results
                    if not r.skipped
                ],
            )

    # ------------------------------------------------------------------ article pages
    def articles_to_read(self, ingested_since: dt.datetime, limit: int) -> list[PageTarget]:
        rows = self.conn.execute(
            """SELECT id, url, title, source_id, coalesce(published_at, ingested_at) FROM article
               WHERE page_fetched_at IS NULL AND url NOT LIKE %s AND ingested_at >= %s
               ORDER BY ingested_at DESC, id LIMIT %s""",
            [GOOGLE_PREFIX, ingested_since, limit],
        ).fetchall()
        return [PageTarget(str(r[0]), str(r[1]), str(r[2]), str(r[3]), cast(dt.datetime, r[4])) for r in rows]

    def save_pages(self, infos: dict[str, PageInfo]) -> None:
        if not infos:
            return
        with self.conn.cursor() as cur:
            cur.executemany(
                """UPDATE article SET page_fetched_at = now(),
                          lead = coalesce(%(lead)s, lead),
                          image_url = coalesce(image_url, %(img)s),
                          paywalled = coalesce(%(pw)s, paywalled)
                   WHERE id = %(id)s""",
                [
                    {"id": aid, "lead": i.lead, "img": i.image_url, "pw": i.paywalled}
                    for aid, i in infos.items()
                ],
            )

    def recent_leads(self, since: dt.datetime) -> list[LeadRow]:
        rows = self.conn.execute(
            """SELECT id, source_id, lead, coalesce(published_at, ingested_at) FROM article
               WHERE lead IS NOT NULL AND ingested_at >= %s""",
            [since],
        ).fetchall()
        return [LeadRow(str(r[0]), str(r[1]), str(r[2]), cast(dt.datetime, r[3])) for r in rows]

    def mark_syndicated(self, copies: dict[str, str]) -> None:
        if not copies:
            return
        with self.conn.cursor() as cur:
            cur.executemany(
                "UPDATE article SET syndicated_of_id = %s WHERE id = %s AND syndicated_of_id IS NULL",
                [(orig, copy) for copy, orig in copies.items()],
            )

    # ------------------------------------------------------------------ embed
    def articles_to_embed(
        self, since: dt.datetime, ingested_since: dt.datetime, limit: int
    ) -> list[tuple[str, str]]:
        # Newest first: after a gap (a missed cron, a backlog) today's news is grouped in the next run, and
        # older rows follow in later runs; every run re-groups the whole window, so order costs nothing.
        rows = self.conn.execute(
            """SELECT id, title FROM article
               WHERE embedding IS NULL
                 AND (coalesce(published_at, ingested_at) >= %s OR ingested_at >= %s)
               ORDER BY coalesce(published_at, ingested_at) DESC, id
               LIMIT %s""",
            [since, ingested_since, limit],
        ).fetchall()
        return [(str(r[0]), str(r[1])) for r in rows]

    def save_embeddings(self, ids: Sequence[str], vectors: npt.NDArray[np.float32], model: str) -> None:
        with self.conn.cursor() as cur:
            cur.executemany(
                "UPDATE article SET embedding = %s, embedding_model = %s WHERE id = %s",
                [(_half(v), model, aid) for aid, v in zip(ids, vectors, strict=True)],
            )

    # ------------------------------------------------------------------ cluster
    def articles_to_group(
        self, since: dt.datetime, unassigned_since: dt.datetime, limit: int, until: dt.datetime | None = None
    ) -> list[ClusterArticle]:
        rows = self.conn.execute(
            """SELECT id, title, lead, source_id, coalesce(published_at, ingested_at) AS at, topic::text,
                      story_id, embedding
               FROM article
               WHERE embedding IS NOT NULL
                 AND (coalesce(published_at, ingested_at) >= %s OR (story_id IS NULL AND ingested_at >= %s))
                 AND (%s::timestamptz IS NULL OR coalesce(published_at, ingested_at) <= %s)
               ORDER BY at DESC, id DESC LIMIT %s""",
            [since, unassigned_since, until, until, limit],
            binary=True,  # halfvec as 2 bytes a dimension, not text: ~12 MB a run for 6,000 articles
        ).fetchall()
        return [
            ClusterArticle(
                id=str(r[0]),
                title=str(r[1]),
                lead=None if r[2] is None else str(r[2]),
                source_id=str(r[3]),
                at=cast(dt.datetime, r[4]),
                topic=Topic(str(r[5])) if r[5] is not None else None,
                story_id=None if r[6] is None else str(r[6]),
                vector=_np(r[7]),
            )
            for r in reversed(rows)
        ]

    def save_clusters(self, stories: Sequence[StoryWrite], members: Sequence[Membership]) -> None:
        params: list[dict[str, Any]] = [
            {
                "id": s.id,
                "title": s.title,
                "topic": s.topic.value if s.topic else None,
                "at": s.last_activity_at,
            }
            for s in stories
        ]
        with self.conn.cursor() as cur:
            cur.executemany(
                """INSERT INTO story (id, title, topic, last_activity_at, summary_stale)
                   VALUES (%(id)s, %(title)s, %(topic)s::topic, %(at)s, false)""",
                [p for p, s in zip(params, stories, strict=True) if s.created],
            )
            cur.executemany(
                """UPDATE story SET last_activity_at = greatest(last_activity_at, %(at)s),
                                   topic = coalesce(topic, %(topic)s::topic),
                                   updated_at = now()
                   WHERE id = %(id)s""",
                [p for p, s in zip(params, stories, strict=True) if not s.created],
            )
            # stories that lose an article get their counts refreshed too
            cur.execute(
                """SELECT DISTINCT story_id FROM article
                   WHERE id = ANY(%s::text[]) AND story_id IS NOT NULL""",
                [[m.article_id for m in members]],
            )
            ids = sorted(
                {str(r[0]) for r in cur.fetchall()} | {s.id for s in stories} | {m.story_id for m in members}
            )
            cur.executemany(
                "UPDATE article SET story_id = %s, story_similarity = %s WHERE id = %s",
                [(m.story_id, m.similarity, m.article_id) for m in members],
            )
            cur.execute("SELECT refresh_story_stats(%s::text[])", [ids])
            # newest member time: a story that lost its newest article must not keep sorting as fresh
            cur.execute(
                """UPDATE story s SET last_activity_at = m.at
                   FROM (SELECT story_id, max(coalesce(published_at, ingested_at)) AS at FROM article
                         WHERE story_id = ANY(%s::text[]) GROUP BY story_id) m
                   WHERE s.id = m.story_id AND s.last_activity_at IS DISTINCT FROM m.at""",
                [ids],
            )
            cur.execute(
                """UPDATE story SET summary_stale = summary_stale OR (
                       source_count >= 2
                       AND (summary IS NULL OR abs(article_count - summary_article_count) >= %s))
                   WHERE id = ANY(%s::text[])""",
                [RESUMMARISE_GROWTH, ids],
            )

    # ------------------------------------------------------------------ storage
    def prune(
        self,
        settled_at: dt.datetime,
        settled_ingested: dt.datetime,
        archive_before: dt.datetime | None,
        runs_before: dt.datetime,
    ) -> dict[str, int]:
        p = {"at": settled_at, "ing": settled_ingested, "arch": archive_before, "runs": runs_before}
        settled = "coalesce(a.published_at, a.ingested_at) < %(at)s AND a.ingested_at < %(ing)s"
        with self.conn.cursor() as cur:
            # never shown: in no story, or in a settled one-outlet story. Labelled rows (eval data) stay.
            cur.execute(
                f"""DELETE FROM article a
                    WHERE {settled}
                      AND (a.story_id IS NULL OR a.story_id IN (
                           SELECT id FROM story WHERE source_count < 2 AND last_activity_at < %(at)s))
                      AND NOT EXISTS (SELECT 1 FROM labeling.article_label l WHERE l.article_id = a.id)
                    RETURNING a.story_id""",
                p,
            )
            gone = cur.fetchall()
            unshown = len(gone)
            cur.execute(
                "SELECT refresh_story_stats(%s::text[])",
                [sorted({str(r[0]) for r in gone if r[0] is not None})],
            )
            cur.execute(
                """DELETE FROM story s WHERE s.source_count < 2 AND s.last_activity_at < %(at)s
                     AND NOT EXISTS (SELECT 1 FROM article a WHERE a.story_id = s.id)""",
                p,
            )
            stories = cur.rowcount
            cur.execute(
                # a story still growing keeps its members' text (summaries read the oldest ones)
                f"""UPDATE article a SET embedding = NULL, lead = NULL, description = NULL
                    WHERE {settled}
                      AND (a.embedding IS NOT NULL OR a.lead IS NOT NULL OR a.description IS NOT NULL)
                      AND NOT EXISTS (SELECT 1 FROM story s
                                      WHERE s.id = a.story_id AND s.last_activity_at >= %(at)s)""",
                p,
            )
            slimmed = cur.rowcount
            archived = 0
            if archive_before is not None:
                cur.execute(
                    """DELETE FROM article WHERE coalesce(published_at, ingested_at) < %(arch)s
                       RETURNING story_id""",
                    p,
                )
                gone = cur.fetchall()
                archived = len(gone)
                touched = sorted({str(r[0]) for r in gone if r[0] is not None})
                cur.execute(
                    """DELETE FROM story s WHERE s.id = ANY(%s::text[])
                         AND NOT EXISTS (SELECT 1 FROM article a WHERE a.story_id = s.id)""",
                    [touched],
                )
                stories += cur.rowcount
                cur.execute("SELECT refresh_story_stats(%s::text[])", [touched])
            cur.execute("DELETE FROM pipeline_run WHERE started_at < %(runs)s AND status <> 'RUNNING'", p)
            runs = cur.rowcount
        return {
            "pruned_unshown": unshown,
            "pruned_slimmed": slimmed,
            "pruned_stories": stories,
            "pruned_archive": archived,
            "pruned_runs": runs,
        }

    # ------------------------------------------------------------------ summarize
    def stories_to_summarize(self, active_since: dt.datetime, limit: int) -> list[StoryInput]:
        ids = [
            str(r[0])
            for r in self.conn.execute(
                """SELECT id FROM story
                   WHERE summary_stale AND source_count >= 2 AND last_activity_at >= %s
                   ORDER BY source_count DESC, last_activity_at DESC, id LIMIT %s""",
                [active_since, limit],
            ).fetchall()
        ]
        if not ids:
            return []
        rows = self.conn.execute(
            """SELECT story_id, id, source_id, name, lean, title, description FROM (
                 SELECT a.story_id, a.id, a.source_id, s.name, s.lean::text AS lean, a.title, a.description,
                        coalesce(a.published_at, a.ingested_at) AS at,
                        row_number() OVER (PARTITION BY a.story_id, a.source_id
                                           ORDER BY coalesce(a.published_at, a.ingested_at), a.id) AS rn
                 FROM article a JOIN source s ON s.id = a.source_id
                 WHERE a.story_id = ANY(%s::text[])) x
               ORDER BY story_id, rn, at, id""",
            [ids],
        ).fetchall()
        by_story: dict[str, list[SummaryArticle]] = {i: [] for i in ids}
        for r in rows:
            arts = by_story[str(r[0])]
            if len(arts) < MAX_ARTICLES:  # one article per outlet first, then second ones
                arts.append(
                    SummaryArticle(
                        id=str(r[1]),
                        source_id=str(r[2]),
                        source_name=str(r[3]),
                        lean=None if r[4] is None else str(r[4]),
                        title=str(r[5]),
                        description=None if r[6] is None else str(r[6]),
                    )
                )
        return [StoryInput(i, by_story[i]) for i in ids]

    def save_summaries(self, summaries: dict[str, dict[str, Any]]) -> None:
        with self.conn.cursor() as cur:
            cur.executemany(
                """UPDATE story SET summary = %s, title = %s, summary_updated_at = now(),
                                    summary_stale = false, summary_article_count = article_count,
                                    topic = coalesce(%s::topic, topic), updated_at = now()
                   WHERE id = %s""",
                [
                    (Jsonb({k: v for k, v in s.items() if k != TOPIC_KEY}), s["title"], s.get(TOPIC_KEY), sid)
                    for sid, s in summaries.items()
                ],
            )

    # ------------------------------------------------------------------ run bookkeeping
    def try_lock(self) -> bool:
        row = self.conn.execute("SELECT pg_try_advisory_lock(%s)", [LOCK_KEY]).fetchone()
        return bool(row and row[0])

    def unlock(self) -> None:
        self.conn.execute("SELECT pg_advisory_unlock(%s)", [LOCK_KEY])

    def start_run(self, trigger: str, git_sha: str | None) -> str:
        run_id = new_id()
        with self.transaction():
            # We hold the lock, so any RUNNING row is a run that died (OOM, cancelled job).
            self.conn.execute(
                """UPDATE pipeline_run SET status = 'FAILED', finished_at = now(),
                          error = coalesce(error, 'interrupted: no finish recorded')
                   WHERE status = 'RUNNING'"""
            )
            self.conn.execute(
                "INSERT INTO pipeline_run (id, trigger, git_sha) VALUES (%s, %s, %s)",
                [run_id, trigger, git_sha],
            )
        return run_id

    def finish_run(self, run_id: str, status: str, counts: dict[str, int], error: str | None) -> None:
        self.conn.execute(
            """UPDATE pipeline_run SET finished_at = now(), status = %s::run_status, counts = %s, error = %s
               WHERE id = %s""",
            [status, Jsonb(counts), error, run_id],
        )
