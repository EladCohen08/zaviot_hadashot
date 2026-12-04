"""Stage 2: embed every article grouping can reach that has no vector yet (newest first, capped per run).

A model error raises and aborts the run: rows keep `embedding IS NULL` and the next run retries them."""

from __future__ import annotations

import datetime as dt
import logging
import time

from zaviot_pipeline.config import Settings
from zaviot_pipeline.embedder import Embedder
from zaviot_pipeline.repository import Repository

log = logging.getLogger(__name__)


def run_embed(
    repo: Repository, embedder: Embedder, settings: Settings, *, now: dt.datetime | None = None
) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    todo = repo.articles_to_embed(
        now - dt.timedelta(hours=settings.window_hours),
        now - dt.timedelta(hours=settings.late_hours),
        settings.embed_cap_per_run,
    )
    if not todo:
        return {"embedded": 0}
    t0 = time.perf_counter()
    vectors = embedder.embed([title for _, title in todo])
    secs = time.perf_counter() - t0
    with repo.transaction():
        repo.save_embeddings([aid for aid, _ in todo], vectors, settings.embed_model)
    log.info("embedded %d articles in %.1fs (%.0f/s)", len(todo), secs, len(todo) / max(secs, 1e-9))
    return {"embedded": len(todo), "embed_ms": int(secs * 1000)}
