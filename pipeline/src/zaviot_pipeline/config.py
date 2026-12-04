"""Runtime settings, read from the environment (and `pipeline/.env` when present)."""

from __future__ import annotations

from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- storage
    database_url: SecretStr | None = Field(default=None, description="postgresql://… (local Docker or Neon)")

    # --- embedding (see docs/clustering.md for why these values)
    embed_model: str = "BAAI/bge-m3"
    embed_batch_size: int = 32
    embed_max_seq_length: int = 128
    model_cache_dir: Path | None = Field(default=None, description="HF cache dir; defaults to HF_HOME")
    embed_threads: int | None = None
    embed_cap_per_run: int = 1000  # the v1 backlog (15k rows) drains over several runs, after new rows

    # --- story grouping (docs/clustering.md; the pair model is grouping_model.json)
    window_hours: float = 72.0  # every run re-groups the articles of this window
    group_tau: float | None = None  # overrides the model's merge threshold (tests, experiments)
    cluster_cap_per_run: int = 12000  # newest articles of the window grouped per run (~2,000 a day)
    # An article embedded late (an outage, a backfill) whose time is already outside the window is still
    # grouped if it was ingested this recently.
    late_hours: float = 48.0

    # --- storage (docs/ops.md): once grouping can't reach an article any more ("settled": older than the
    # window + 24 h and ingested more than `late_hours` ago) its vector, lead and feed text are cleared, and
    # it is deleted if its story has one outlet (the site never shows those). `archive_days`: everything
    # older is deleted (None = keep forever).
    archive_days: float | None = 45.0  # what fits the free tier under 60 % (docs/ops.md)
    run_log_days: float = 30.0  # pipeline_run rows kept

    # --- ingest
    fetch_timeout_s: float = 15.0
    fetch_concurrency: int = 10
    fetch_retries: int = 2
    fetch_budget_s: float = 240.0  # whole fetch; feeds not reached are skipped, not marked failed
    feed_dead_after_hours: float = 6.0  # a feed failing this long is DEAD: logged, counted, run is PARTIAL
    page_cap_per_run: int = 300  # article pages read per run (lead, og:image); the rest wait for the next run
    page_budget_s: float = 120.0
    max_article_age_hours: float = 72.0

    # --- summaries
    gemini_api_key: SecretStr | None = None
    summary_model: str = "gemini-3.5-flash-lite"
    summary_cap_per_run: int = 40
    summary_timeout_s: float = 30.0  # per attempt; up to 3 attempts on 5xx
    # No new call after this. The free tier allows ~15 calls a minute (measured: ~11 a minute sequentially,
    # 429 past ~17 in a minute), so a longer budget only makes the run slower; stale stories wait 15 min.
    summary_budget_s: float = 90.0

    # --- side effects at the end of a run (all optional)
    revalidate_url: str | None = None
    revalidate_secret: SecretStr | None = None
    healthcheck_url: str | None = None

    def require_database_url(self) -> str:
        if not self.database_url:  # unset, or an empty CI secret
            raise RuntimeError("DATABASE_URL is not set")
        return self.database_url.get_secret_value()
