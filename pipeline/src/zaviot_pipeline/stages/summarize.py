"""Stage 4: write summaries for stories that need one (new on the site, or grown), capped per run.

API calls happen outside any transaction; the results are written in one transaction at the end. A missing
key, a quota error or a bad answer leaves `summary_stale = true`, so the next run tries again, and the
job still succeeds."""

from __future__ import annotations

import datetime as dt
import logging

from zaviot_pipeline.config import Settings
from zaviot_pipeline.repository import Repository
from zaviot_pipeline.summarizer import Summarizer, summaries_for

log = logging.getLogger(__name__)


def run_summarize(
    repo: Repository, summarizer: Summarizer | None, settings: Settings, *, now: dt.datetime | None = None
) -> dict[str, int]:
    now = now or dt.datetime.now(dt.UTC)
    stories = repo.stories_to_summarize(
        now - dt.timedelta(hours=settings.window_hours), settings.summary_cap_per_run
    )
    if not stories:
        return {"summaries": 0}
    if summarizer is None:
        log.warning("GEMINI_API_KEY not set: %d stories keep summary_stale", len(stories))
        return {"summaries": 0, "summaries_skipped_no_key": len(stories)}
    done, failed = summaries_for(summarizer, stories, budget_s=settings.summary_budget_s)
    if done:
        with repo.transaction():
            repo.save_summaries(done)
    return {
        "summaries": len(done),
        "summaries_failed": len(failed),
        "summaries_pending": len(stories) - len(done),
    }
