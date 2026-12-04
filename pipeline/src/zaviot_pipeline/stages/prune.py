"""Stage 5: keep the database small (Neon free tier, 0.5 GB; docs/ops.md).

An article is *settled* once grouping can no longer reach it: published (else ingested) more than
`window_hours` + 24 h ago and ingested more than `late_hours` ago. Then nothing reads its vector, lead or feed
text, so they are cleared (once its story has gone quiet too: summaries read a story's oldest articles), and
if its story has a single outlet (never shown on the site) it is deleted, unless it carries an eval label.
Articles older than `archive_days` are deleted with their stories. Selected by state, so a skipped run is
caught up by the next."""

from __future__ import annotations

import datetime as dt
import logging

from zaviot_pipeline.config import Settings
from zaviot_pipeline.repository import Repository

log = logging.getLogger(__name__)

SETTLE_MARGIN = dt.timedelta(hours=24)


def settled_cutoffs(settings: Settings, now: dt.datetime) -> tuple[dt.datetime, dt.datetime]:
    """(published-or-ingested before, ingested before): both hold = settled."""
    return (
        now - dt.timedelta(hours=settings.window_hours) - SETTLE_MARGIN,
        now - dt.timedelta(hours=settings.late_hours),
    )


def run_prune(repo: Repository, settings: Settings, *, now: dt.datetime | None = None) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    at, ingested = settled_cutoffs(settings, now)
    archive = now - dt.timedelta(days=settings.archive_days) if settings.archive_days else None
    with repo.transaction():
        counts = repo.prune(at, ingested, archive, now - dt.timedelta(days=settings.run_log_days))
    log.info("prune %s", counts)
    return counts
