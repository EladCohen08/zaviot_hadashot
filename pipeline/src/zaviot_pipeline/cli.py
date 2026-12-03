"""`zaviot-pipeline run`: one batch run against DATABASE_URL (what the cron job calls)."""

from __future__ import annotations

import argparse
import logging
import os
import sys

from zaviot_pipeline.config import Settings
from zaviot_pipeline.db import PostgresRepository, connect
from zaviot_pipeline.embedder import SentenceTransformerEmbedder
from zaviot_pipeline.runner import RunOutcome, notify, run_once
from zaviot_pipeline.summarizer import GeminiSummarizer, Summarizer


def setup_logging(level: str) -> None:
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        stream=sys.stdout,
    )
    for noisy in ("httpx", "httpcore", "sentence_transformers", "google_genai"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="zaviot-pipeline")
    sub = ap.add_subparsers(dest="cmd", required=True)
    run = sub.add_parser("run", help="fetch, embed, cluster, summarise once")
    run.add_argument("--trigger", default=os.environ.get("PIPELINE_TRIGGER", "manual"))
    run.add_argument("--no-summaries", action="store_true", help="skip the LLM stage (stories stay stale)")
    run.add_argument("--log-level", default="INFO")
    a = ap.parse_args(argv)

    setup_logging(a.log_level)
    s = Settings()
    embedder = SentenceTransformerEmbedder(
        s.embed_model,
        batch_size=s.embed_batch_size,
        max_seq_length=s.embed_max_seq_length,
        cache_dir=s.model_cache_dir,
        threads=s.embed_threads,
    )
    summarizer: Summarizer | None = None
    if s.gemini_api_key and not a.no_summaries:
        summarizer = GeminiSummarizer(
            s.gemini_api_key.get_secret_value(), s.summary_model, timeout_s=s.summary_timeout_s
        )
    try:
        with connect(s.require_database_url()) as conn:
            outcome = run_once(
                PostgresRepository(conn),
                s,
                embedder=embedder,
                summarizer=summarizer,
                trigger=a.trigger,
                git_sha=os.environ.get("GITHUB_SHA"),
            )
    except Exception as e:  # DB down, or finish_run lost the connection: still tell the monitor
        logging.getLogger(__name__).exception("run crashed")
        outcome = RunOutcome("FAILED", None, {}, f"{type(e).__name__}: {e}"[:2000])
    notify(s, outcome)
    print(
        f"{outcome.status} run={outcome.run_id} {outcome.counts}"
        + (f" error={outcome.error}" if outcome.error else "")
    )
    return outcome.exit_code


if __name__ == "__main__":
    raise SystemExit(main())
