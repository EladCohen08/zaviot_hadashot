# 0001. One Python batch job replaces the TS scraper and the model server

Date: 2026-12-03 · Status: accepted

## Context
Ingest and clustering ran as a long-lived TypeScript loop (`apps/scraper`) that called a separate Python model
server (`apps/ai/server.py`) over HTTP for embeddings and cross-encoder scores. The seam failed silently: a model
error filled scores with zeros and the run reported OK. Two languages held two dedupe implementations, the
loop needed an always-on box, and nothing recorded whether a run succeeded.

## Decision
`pipeline/` is one Python 3.12 package (uv, pydantic-settings, psycopg 3, httpx, ruff, pyright strict, pytest),
run as an idempotent batch job every 15 minutes:

fetch feeds → normalise + dedupe → embed (bge-m3, in-process on CPU) → online story clustering → summaries →
Postgres. Prisma (`packages/db`) stays the schema owner; Python uses plain SQL.

- **Models in-process.** bge-m3 is loaded inside the job and cached on disk (`HF_HOME`), no server to keep up.
- **Protocols with fakes.** `Embedder`, `Summarizer` and `Repository` are protocols; tests use fakes, so the
  fast check (`ruff`, `pyright`, `pytest`) needs no model or database and runs in ~20 s.
- **Errors raise.** A model error aborts the stage; nothing is ever filled with zeros.
- **Quality is a test.** `zaviot-eval --check` fails CI when story-grouping F1 drops > 2 pts (docs/clustering.md).

## Consequences
- The web app (TypeScript) and the pipeline (Python) share only the database schema.
- Cold start downloads bge-m3 (~2.3 GB) once per cache; a run on a warm cache needs ~2.5 GB RAM.
- The TS scraper and `server.py` are deleted once the pipeline runs end to end.
