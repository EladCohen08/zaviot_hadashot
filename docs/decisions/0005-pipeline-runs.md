# 0005. Pipeline runs: one idempotent batch, DB as the queue, advisory lock

Date: 2026-12-03 · Status: accepted

## Context
The pipeline (ADR 0001) runs every 15 minutes on a GitHub Actions cron with no server of its own. A run can be
killed at any point (timeout, runner loss, model or API error), two runs can overlap, and the Gemini key or
quota can be missing. The site (`apps/feed`) needs to know when to refresh its cache and whether the data is fresh.

## Decision
- **The database is the queue.** Each stage picks its work by state: `article.embedding IS NULL`,
  `article.story_id IS NULL`, `story.summary_stale`. Each stage writes in one transaction. A run that dies is
  finished by the next one; nothing is lost or done twice.
- **One run at a time:** `pg_try_advisory_lock(0x7A6176696F74)` on a session (needs the direct, non-pooled
  connection). A second run exits at once with status `LOCKED` and exit code 0; the workflow's `concurrency`
  group guards the same thing on the Actions side.
- **Every run is a `pipeline_run` row:** `RUNNING` at the start, then `OK`, `PARTIAL` (a feed dead for 6 h, ADR 0006; or summaries failed or hit
  quota) or `FAILED` (`error` = `<stage>: <exception>`), plus `counts` per stage and `duration_ms`. A row left
  `RUNNING` by a killed run is marked `FAILED` ("interrupted") by the next run. Exit code 1 only on `FAILED`.
- **Models fail loudly:** an embedding error fails the run (no zero vectors). A missing `GEMINI_API_KEY` or a
  quota error does not: the stories stay `summary_stale` and the next run picks them up. Summaries are capped per
  run (`SUMMARY_CAP_PER_RUN`, default 40), most-covered stories first.
- **After a good run, notify** (best effort, never fails the run):
  - `POST $REVALIDATE_URL` with body `{"ts": <unix s>, "run_id": ..., "counts": {...}}` and header
    `x-zaviot-signature: sha256=<hex HMAC-SHA256(REVALIDATE_SECRET, raw body)>`, the contract of
    `apps/feed/app/api/revalidate` (ts within 5 minutes, each body once).
  - `POST $HEALTHCHECK_URL` (or `…/fail` on a failed run) for an external cron monitor.
- **The cron stays off** (`workflow_dispatch` only) until the repo is public; the same image also runs anywhere
  via `pipeline/Dockerfile`.

## Consequences
- Re-running is always safe; recovery is "run it again".
- Freshness is visible on `/status` and `/api/health` (last `OK`/`PARTIAL` row) without a separate monitor.
- Summaries can lag a run or two under quota; the site shows the story without them meanwhile.
