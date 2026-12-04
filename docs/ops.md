# Operations: run time, storage, retention

Measured on prod (Neon free tier via Vercel, GitHub Actions `ubuntu-latest`), 2026-12-04. Times in Israel time.

## Pipeline run time

One run = ingest, embed, cluster, summarize, prune (`pipeline/src/zaviot_pipeline/runner.py`), every 15 minutes
(`.github/workflows/pipeline.yml`, timeout 14 min).

| Step | First run (13:25, cold) | Warm run with backlog (13:46) | Steady state (measured 17:15-22:55) |
|---|---|---|---|
| setup + model cache restore (2.7 GB) | 8 s (cache miss) | 43 s (34 s restore) | ~40 s |
| ingest: 86 feeds + up to 300 article pages | 52 s | 49 s | ~50 s |
| model load | 12 s + download | 3 s (+ ~8 s Hub checks) | 3 s (offline) |
| embed (bge-m3, CPU, ~10/s) | 1,000 in 147 s | 1,000 in 105 s (backlog) | ~60 new a run: ~6 s |
| cluster (72 h window) | 4 s | 3 s | ~3 s |
| summaries (Gemini free tier) | 17 then 429 | 40 in 215 s | ≤ 90 s budget |
| **job total** (`run` job) | **5 min 11 s** | **7 min 05 s** | **median 2 min 03 s, max 4 min 03 s** (11 runs) |

What moved the time and what didn't:
- **Summaries were the slowest stage**: the free tier allows ~15 calls a minute (40 sequential calls took 3.6 min;
  the first run hit a 429 after 17 in a minute). Parallel calls can't beat a rate limit, so the stage now stops
  after 90 s (`SUMMARY_BUDGET_S`); stale stories are summarised by the next run.
- **Model cache hit → `HF_HUB_OFFLINE=1`**: no ~40 Hub round trips, and a Hub outage can't fail a run.
- **Quantized ONNX bge-m3 (int8, 570 MB) — measured, not shipped.** On the gold set (3,664 texts, this host's
  4 CPUs): 8.6 texts/s vs 6.7 for torch fp32 (1.3×), load 2.6 s vs 4.8 s; story-grouping pair F1 test 0.626 vs
  0.637, dev 0.624 vs 0.628 (inside the CI gate's 2 points, but a loss). In steady state a run embeds ~60 titles
  (~6 s), so the gain is the smaller cache restore (~25 s a run), not worth a lower grouping score and a
  hand-built ONNX artifact. Measured with a one-off script, not kept in the repo.

### Schedule

The cron (`7,22,37,52 * * * *`) is registered, but GitHub fired no `schedule` run for this repo in the first
3 hours (2026-12-04 13:28-16:15 Israel time; githubstatus green; disabling/re-enabling and moving the minutes
didn't help). Until it does, each manually dispatched run starts the next one 15 minutes after it started (job
`next` in `pipeline.yml`). Restart the chain: `gh workflow run pipeline.yml`. Stop it: dispatch with
`-f chain=false`. Once scheduled runs appear, delete the `next` job.

## Storage (Neon free tier: 0.5 GB; we stay under 60 % = 300 MB)

Measured bytes (prod, `pg_column_size` and index size / rows; trigram indexes rebuilt compact on 19k titles):

| Item | Bytes |
|---|---|
| article row, full (vector 2,052 + lead ~850 + feed text ~390 + the rest) | ~2,100 heap/toast + ~1,100 indexes |
| article row, settled (vector, lead and feed text cleared) | ~540 heap + ~1,100 indexes ≈ **1.7 KB** |
| story shown on the site (≥ 2 outlets; summary JSON ~1.3 KB) | ~1.2 KB row + ~0.9 KB indexes ≈ **2.1 KB** |
| HNSW vector indexes (dropped, nothing queried them) | were ~2.7 KB an article |
| trigram GIN, default `fastupdate` vs compact | 1.5 KB vs 0.2 KB an article; 2.3 KB vs 0.5 KB a story |

Retention (`stages/prune.py`, every run):
1. **Settled** = published > window + 24 h (96 h) ago and ingested > 48 h ago: grouping can't reach it any more.
   Its vector, lead and feed text are cleared once its story has gone quiet (summaries read a story's oldest
   articles).
2. Settled articles in no story or in a **one-outlet story** (never shown) are deleted, with those stories
   (~half of all articles). Articles with an eval label stay.
3. Everything older than **`ARCHIVE_DAYS` = 45** is deleted with its stories. `pipeline_run` rows: 30 days.
4. Deleted space is reused by later rows (autovacuum), so the database file stops growing once retention
   holds; it does not shrink.

### Measured (2026-12-04 22:58 Israel time)

After the 45-day backfill (2026-10-21 to today, 36,156 articles kept, 115-327 shown stories a day): **156 MB
(31 %)**. Live runs prune ~350-600 settled rows a run while the backfill's last days settle.

### Projection (12 months)

Assumed live volume ~3,500 articles a day (measured so far: ~1,500-1,900 a full day, ~100 an hour at night), ~52 % in shown
stories, ~550 shown stories a day (measured: ~170-330):

| Part | Size |
|---|---|
| system catalogs, labeling schema, feeds, runs | ~25 MB |
| working set: ~4 days of full rows (~3.2 KB each with indexes) | ~45 MB |
| archive: 45 days × (1,820 kept articles × 1.7 KB + 550 stories × 2.1 KB) | ~190 MB |
| **steady state, from day ~45 on, through month 12** | **~260 MB (52 %)** |

Without retention the same volume is ~30 MB a day: the free tier would be full in ~2 weeks. Keeping 90 days
would need ~450 MB: past the 60 % line, so 45 days it is; a paid Neon plan (or moving old stories to static
files) is what longer history would take.

Check it:
```sql
select pg_size_pretty(pg_database_size(current_database()));
select date(coalesce(published_at, ingested_at) at time zone 'Asia/Jerusalem') d, count(*) from article group by 1 order by 1;
```

## Deploying a schema change

Migrations are not applied by CI. After the PR that needs one merges (code first when the migration removes
something the old code writes):
`cd packages/db && DIRECT_URL=<DATABASE_URL_UNPOOLED> npx prisma migrate deploy`.
