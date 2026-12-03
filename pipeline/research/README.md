# research: the old labelling and pair-mining scripts

Moved here from `apps/ai` when the Python pipeline replaced `apps/scraper` and `apps/ai/server.py`
([ADR 0001](../../docs/decisions/0001-python-batch-pipeline.md)). Kept for reference and for growing the labelled
set; nothing in the pipeline imports them, and they are not linted, type-checked or tested.

| Path | What it was for |
|---|---|
| `labelers/` | Labelling headline pairs as same / different story: a terminal and a GUI labeller, a Gemini bulk labeller, hard-pair mining, distribution checks, uploads of the labels |
| `miners/` | Mining easy positive and negative pairs from the v1 database |
| `export_pairs.py`, `export_labels.py`, `upload_*.py` (incl. `upload_all_pairs.py`, formerly at the repo root) | Moving pairs and labels between JSON files and the database |
| `simi_dis.py`, `validate.py`, `test.py`, `test_models_colab.py`, `quantize.py` | Model comparisons and the cross-encoder quantisation of the old setup |
| `src/sync_engine.py` | A one-off sync of a labelled gold set into the v1 tables |
| `*.json` | Pair sets and labels; `zaviot_labeled_pairs.json` is the source of the eval fixture (`../src/zaviot_pipeline/evaluation/data/`) |

They target the v1 schema (camelCase tables) and `psycopg2`; install with `pip install -r requirements.txt` in a
separate venv. Several read `DIRECT_URL` from the repo `.env`: point it at a local copy, never production.
