# zaviot-pipeline

The batch job behind Zaviot Hadashot: fetch Israeli outlets' feeds → normalise and dedupe → embed headlines with
bge-m3 on CPU → group them into stories → write structured summaries → Postgres. Design:
[docs/decisions](../docs/decisions/), grouping and its accuracy: [docs/clustering.md](../docs/clustering.md).

```bash
cd pipeline
uv sync                                    # Python 3.12, CPU-only torch
uv run ruff check && uv run pyright && uv run pytest -q   # fast check (~20 s, fakes, no model, no DB)
uv run zaviot-eval                         # story-grouping accuracy on the hand-labelled fixture
uv run zaviot-eval --live                  # same, embedding with the real model (downloads bge-m3)
```

| Module | Role |
|---|---|
| `config.py` | Settings from env (`DATABASE_URL`, `JOIN_THRESHOLD`, `GEMINI_API_KEY`, …) |
| `text.py` | Cleaning, the dedupe key, the junk filter, gershayim normalisation |
| `embedder.py` | `Embedder` protocol and the bge-m3 implementation; errors raise, never zero-fill |
| `clustering.py` | Online centroid clustering, shared by production and the eval |
| `evaluation/` | `zaviot-eval`: pairwise / B-cubed F1 and pair AUC on the committed fixture, CI guard |
