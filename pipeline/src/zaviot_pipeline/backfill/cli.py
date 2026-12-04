"""`zaviot-backfill --from 2026-10-05 --to 2026-12-01`: fill the archive from outlets' sitemap archives.

Idempotent and resumable: state (pages read, finished days) lives in `--state-dir`; rerun the same command
after a stop and it carries on. Logs one JSON line a day to `<state-dir>/days.jsonl`. Exit 2 when the
database passed `--max-db-mb`."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import logging
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from zaviot_pipeline.backfill.archives import ARCHIVES, SitemapGetter, list_entries
from zaviot_pipeline.backfill.pagecache import PageCache
from zaviot_pipeline.backfill.pg import PostgresBackfillStore
from zaviot_pipeline.backfill.run import Backfill, SizeLimitError
from zaviot_pipeline.cli import setup_logging
from zaviot_pipeline.config import Settings
from zaviot_pipeline.db import PostgresRepository, connect
from zaviot_pipeline.embedder import SentenceTransformerEmbedder

log = logging.getLogger(__name__)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="zaviot-backfill", description=__doc__)
    ap.add_argument(
        "--from", dest="first", type=dt.date.fromisoformat, required=True, help="first day (Israel)"
    )
    ap.add_argument(
        "--to", dest="last", type=dt.date.fromisoformat, required=True, help="last day, inclusive"
    )
    ap.add_argument("--state-dir", type=Path, default=Path("backfill-state"))
    ap.add_argument("--outlets", help="comma-separated source slugs (default: every archive)")
    ap.add_argument("--max-db-mb", type=int, default=250)
    ap.add_argument("--no-catch-up", action="store_true", help="skip the replays from the last day to now")
    ap.add_argument("--log-level", default="INFO")
    a = ap.parse_args(argv)

    setup_logging(a.log_level)
    s = Settings()
    url = s.require_database_url()
    archives = ARCHIVES
    if a.outlets:
        wanted = set(a.outlets.split(","))
        archives = tuple(x for x in ARCHIVES if x.slug in wanted)
    state: Path = a.state_dir
    getter = SitemapGetter(state / "sitemaps")
    try:
        entries = list_entries(getter, a.first, a.last, archives)
    finally:
        getter.close()
    log.info("%d archive entries for %s..%s", len(entries), a.first, a.last)

    @contextmanager
    def open_db() -> Generator[tuple[PostgresRepository, PostgresBackfillStore]]:
        with connect(url) as conn:
            yield PostgresRepository(conn), PostgresBackfillStore(conn)

    def log_day(day: dt.date, counts: dict[str, int]) -> None:
        with (state / "days.jsonl").open("a") as f:
            f.write(json.dumps({"day": day.isoformat(), **counts}) + "\n")

    embedder = SentenceTransformerEmbedder(
        s.embed_model,
        batch_size=s.embed_batch_size,
        max_seq_length=s.embed_max_seq_length,
        cache_dir=s.model_cache_dir,
        threads=s.embed_threads,
    )
    cache = PageCache(state / "state.sqlite")
    bf = Backfill(
        open_db,
        cache,
        embedder,
        s,
        max_db_bytes=a.max_db_mb * 2**20,
        log_day=log_day,
    )
    try:
        if a.no_catch_up:
            bf.run(a.first, a.last, entries, now=dt.datetime.combine(a.last, dt.time(), dt.UTC))
        else:
            bf.run(a.first, a.last, entries, now=dt.datetime.now(dt.UTC))
    except SizeLimitError as e:
        log.error("stopped: %s", e)
        return 2
    finally:
        cache.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
