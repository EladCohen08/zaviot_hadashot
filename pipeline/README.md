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
```

| Module | Role |
|---|---|
| `config.py` | Settings from env (`DATABASE_URL`, `JOIN_THRESHOLD`, `GEMINI_API_KEY`, …) |
| `text.py` | Cleaning, the dedupe key, the junk filter, gershayim normalisation |
| `embedder.py` | `Embedder` protocol and the bge-m3 implementation; errors raise, never zero-fill |
| `clustering.py` | Online centroid clustering, shared by production and the eval |
| `ingest/` | Feeds → items: `fetch` (httpx, conditional GET, retries, per-host cap), `parse` (feedparser + Israeli-feed quirks, Google News source split), `prepare` (junk, age, outlet resolution, batch dedupe), `images` (og:image, capped) |
| `repository.py`, `db.py` | The `Repository` protocol and its psycopg 3 implementation (plain SQL against schema v2, one transaction per stage) |
| `stages/ingest.py` | Stage 1: fetch → parse → prepare → store, feed health in `source_feed` |
| `evaluation/` | `zaviot-eval`: pairwise / B-cubed F1 and pair AUC on the committed fixture, CI guard |
