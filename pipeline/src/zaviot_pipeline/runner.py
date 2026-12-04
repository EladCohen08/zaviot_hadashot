"""One pipeline run: lock -> PipelineRun row -> ingest, embed, cluster, summarize, prune -> finish -> notify.

Each stage commits its own transaction and selects its work by state, so a run that dies at any point is
finished by the next one. A second run that starts while one is going exits at once (advisory lock)."""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import logging
import time
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx

from zaviot_pipeline.config import Settings
from zaviot_pipeline.embedder import Embedder
from zaviot_pipeline.repository import Repository
from zaviot_pipeline.stages.cluster import run_cluster
from zaviot_pipeline.stages.embed import run_embed
from zaviot_pipeline.stages.ingest import Fetcher, PageFetcher, run_ingest
from zaviot_pipeline.stages.prune import run_prune
from zaviot_pipeline.stages.summarize import run_summarize
from zaviot_pipeline.summarizer import Summarizer

log = logging.getLogger(__name__)

SIGNATURE_HEADER = "x-zaviot-signature"


@dataclass
class RunOutcome:
    status: str  # OK | PARTIAL | FAILED | LOCKED
    run_id: str | None = None
    counts: dict[str, int] = field(default_factory=dict[str, int])
    error: str | None = None

    @property
    def exit_code(self) -> int:
        return 1 if self.status == "FAILED" else 0


def sign(body: bytes, secret: str) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def notify(settings: Settings, outcome: RunOutcome, *, client: httpx.Client | None = None) -> None:
    """Best effort: tell the site to refresh its cache, and ping the cron monitor. Never raises."""
    own = client is None
    c = client or httpx.Client(timeout=10.0)
    try:
        if settings.revalidate_url and settings.revalidate_secret and outcome.status in ("OK", "PARTIAL"):
            # apps/feed/app/api/revalidate: signed raw body, `ts` within 5 min, each body used once
            payload = {"ts": int(time.time()), "run_id": outcome.run_id, "counts": outcome.counts}
            body = json.dumps(payload, separators=(",", ":")).encode()
            sig = sign(body, settings.revalidate_secret.get_secret_value())
            try:
                r = c.post(
                    settings.revalidate_url,
                    content=body,
                    headers={"content-type": "application/json", SIGNATURE_HEADER: sig},
                )
                log.info("revalidate -> HTTP %d", r.status_code)
            except httpx.HTTPError as e:
                log.warning("revalidate failed: %s", e)
        if settings.healthcheck_url:
            url = settings.healthcheck_url.rstrip("/") + ("/fail" if outcome.status == "FAILED" else "")
            try:
                c.post(url, content=(outcome.error or json.dumps(outcome.counts)).encode()[:10_000])
            except httpx.HTTPError as e:
                log.warning("healthcheck ping failed: %s", e)
    finally:
        if own:
            c.close()


def run_once(
    repo: Repository,
    settings: Settings,
    *,
    embedder: Embedder,
    summarizer: Summarizer | None,
    trigger: str = "manual",
    git_sha: str | None = None,
    now: Callable[[], dt.datetime] | None = None,
    fetcher: Fetcher | None = None,
    page_fetcher: PageFetcher | None = None,
) -> RunOutcome:
    clock = now or (lambda: dt.datetime.now(dt.UTC))
    if not repo.try_lock():
        log.info("another run holds the lock; exiting")
        return RunOutcome("LOCKED")
    try:
        run_id = repo.start_run(trigger, git_sha)
        counts: dict[str, int] = {}
        stage = "start"
        t0 = time.perf_counter()
        try:
            stage = "ingest"
            counts |= run_ingest(repo, settings, now=clock(), fetcher=fetcher, page_fetcher=page_fetcher)
            stage = "embed"
            counts |= run_embed(repo, embedder, settings, now=clock())
            stage = "cluster"
            counts |= run_cluster(repo, settings, now=clock())
            stage = "summarize"
            counts |= run_summarize(repo, summarizer, settings, now=clock())
            stage = "prune"
            counts |= run_prune(repo, settings, now=clock())
        except Exception as e:
            counts["duration_ms"] = int((time.perf_counter() - t0) * 1000)
            error = f"{stage}: {type(e).__name__}: {e}"[:2000]
            log.exception("run failed in %s", stage)
            repo.finish_run(run_id, "FAILED", counts, error)
            return RunOutcome("FAILED", run_id, counts, error)
        counts["duration_ms"] = int((time.perf_counter() - t0) * 1000)
        status = "PARTIAL" if counts.get("summaries_failed") or counts.get("feeds_dead") else "OK"
        repo.finish_run(run_id, status, counts, None)
        log.info("run %s %s %s", run_id, status, counts)
        return RunOutcome(status, run_id, counts)
    finally:
        repo.unlock()
