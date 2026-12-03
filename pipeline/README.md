# zaviot-pipeline

The batch job behind Zaviot Hadashot: fetch Israeli outlets' feeds → normalise and dedupe → embed headlines with
bge-m3 on CPU → group them into stories → write structured summaries → Postgres. Design:
[docs/decisions](../docs/decisions/), grouping and its accuracy: [docs/clustering.md](../docs/clustering.md).

```bash
cd pipeline
uv sync                                    # Python 3.12, CPU-only torch
uv run ruff check && uv run pyright && uv run pytest -q   # fast check (~20 s, fakes, no model, no DB)
TEST_DATABASE_URL=postgresql://postgres:test@127.0.0.1:54340/postgres uv run pytest -q  # + SQL contract tests
uv run zaviot-eval                         # story-grouping accuracy on the hand-labelled fixture
uv run zaviot-eval --live                  # same, embedding with the real model (downloads bge-m3)
DATABASE_URL=postgresql://… uv run zaviot-pipeline run   # one full run (downloads bge-m3 on first use)
DATABASE_URL=postgresql://… uv run zaviot-coverage       # per-outlet yield and feed health (docs/ingest.md)
docker build -t zaviot-pipeline . && docker run --rm -e DATABASE_URL=… zaviot-pipeline   # same, in a container
```

A run: advisory lock → `pipeline_run` row → ingest → embed → cluster → summarise → finish the row → notify
([ADR 0005](../docs/decisions/0005-pipeline-runs.md)). Re-running is always safe. In CI it is
`.github/workflows/pipeline.yml` (manual only until the repo is public).

| Env | Default | |
|---|---|---|
| `DATABASE_URL` | required | Direct (non-pooled) Postgres URL: the advisory lock needs a session |
| `GEMINI_API_KEY` | unset | Without it, stories stay `summary_stale` and the run still succeeds |
| `SUMMARY_MODEL`, `SUMMARY_CAP_PER_RUN` | `gemini-3.5-flash-lite`, 40 | |
| `WINDOW_HOURS`, `GROUP_TAU` | 72, unset | Story grouping re-groups this window each run; `GROUP_TAU` overrides the trained merge threshold (docs/clustering.md) |
| `EMBED_CAP_PER_RUN`, `CLUSTER_CAP_PER_RUN` | 1000, 12000 | Embed backlog is worked off over several runs; grouping takes the newest 12,000 window articles |
| `MODEL_CACHE_DIR` / `HF_HOME` | HF default | Where bge-m3 (~2.3 GB) is cached |
| `REVALIDATE_URL`, `REVALIDATE_SECRET` | unset | Signed POST to the site after a good run (ADR 0005) |
| `HEALTHCHECK_URL` | unset | Pinged after each run, `/fail` on failure |
| `FETCH_BUDGET_S`, `FEED_DEAD_AFTER_HOURS` | 240, 6 | Whole-fetch budget; a feed failing this long is DEAD and the run PARTIAL |
| `PAGE_CAP_PER_RUN`, `PAGE_BUDGET_S` | 300, 120 | Article pages read per run for lead, og:image, paywall flag; the rest wait for the next run |

| Module | Role |
|---|---|
| `config.py` | Settings from env (`DATABASE_URL`, `WINDOW_HOURS`, `GEMINI_API_KEY`, …) |
| `text.py` | Cleaning, the dedupe key, the junk filter, gershayim normalisation |
| `embedder.py` | `Embedder` protocol and the bge-m3 implementation; errors raise, never zero-fill |
| `grouping.py`, `grouping_model.json` | Story grouping: pair model (logistic regression on 7 features) + sparse average linkage over the window, shared by production and the eval |
| `ingest/` | Feeds → items: `fetch` (httpx, conditional GET, retries, Retry-After, per-host cap, run budget), `parse` (feedparser + Israeli-feed quirks, Google News source split), `sitemap` (Google News sitemaps), `prepare` (junk, age, outlet resolution, batch dedupe incl. Google copies), `pages` (article page → lead, og:image, paywall flag), `syndication` (same lead at two outlets), `coverage` (`zaviot-coverage`). See [docs/ingest.md](../docs/ingest.md) |
| `repository.py`, `db.py` | The `Repository` protocol and its psycopg 3 implementation (plain SQL against schema v2, one transaction per stage) |
| `stages/` | `ingest` (fallback selection → fetch → parse → prepare → store, feed health and dead feeds), `embed`, `cluster`, `summarize` |
| `summarizer.py` | `Summarizer` protocol, Gemini with a response schema, the StorySummaryV1 JSON (refs → article ids, framing by our leans) |
| `runner.py`, `cli.py` | `zaviot-pipeline run`: lock, run row, stages, notify |
| `evaluation/` | `zaviot-eval`: pairwise / B-cubed F1 and CEAF-e on the committed gold set, CI guard; `train_grouping` refits the pair model on the dev windows |
| `research/` | The old labelling and pair-mining scripts from `apps/ai`, kept for reference (not linted or tested) |
