# Ingest: how articles get in

Stage 1 of the pipeline (`pipeline/src/zaviot_pipeline/stages/ingest.py`). Every run (15 min) it reads every
enabled `source_feed`, parses, cleans, dedupes and stores new `article` rows in one transaction.
Why it looks like this: `docs/decisions/0006-ingest-sources-and-health.md`. Research behind it (how Google
News, Ground News, Techmeme, GDELT and open-source crawlers ingest) is summarised in that ADR.

## Three kinds of feed per outlet

| `source_feed.type` | What | Gives | Misses |
|---|---|---|---|
| `RSS` | the outlet's own RSS/Atom feed | lede, image, exact link | often only the last 10-30 items |
| `SITEMAP` | the outlet's Google News sitemap (`<news:news>`) | every article of the last 2 days, title + time | lede, image (some have `<image:loc>`) |
| `GOOGLE_NEWS` with a `source_id` | a Google News `site:<domain> when:3h` search | works when the site blocks datacenter IPs | redirect links (`news.google.com/rss/articles/...`), no lede, max 100 items a query |
| `GOOGLE_NEWS` without a source | the 8 Hebrew Google News topic feeds | outlets we don't curate | as above |

`priority` decides how a feed is used: below 50 = the outlet's own feeds; **50 = Google `site:` supplement,
fetched every run**; **100 = fallback, fetched only while none of the outlet's other feeds is healthy**
(healthy = fewer than 2 failures in a row and an item newer than 24 h). The seed
(`packages/db/prisma/seed-data.ts`, `google: 'supplement' | 'fallback' | 'off'`) sets this per outlet.

## Dedupe

1. Canonical URL (`ingest/urls.py`): https, lower-case host, no tracking params, no trailing slash.
2. Same outlet + same normalised title (`normalize_title`, 72 h).
3. A Google copy of an outlet's own article: same outlet + trigram similarity of the titles >= 0.6 (pg_trgm
   `similarity`, `text.trigram_similarity` in the batch). Google keeps the page `<title>`, outlet feeds often
   don't: `| וואלה חדשות` tails are stripped first (`prepare.strip_outlet_suffix`). When the outlet's own link
   arrives after the Google copy, the Google row's URL is replaced by it (`upgraded_google_links`).
   Two outlet links with similar titles stay two articles (live-update pages).
4. Google `site:` results with fewer than 3 words (author and tag pages) are junk.

## Health: loud when a source breaks

Per feed (`source_feed`): `last_ok_at`, `consecutive_failures`, `last_error`, `last_item_count`,
`last_item_at` (newest item date in the body: old = the feed answers but stopped updating),
`disabled_reason` (why a feed is off; set in the seed).

Per run (`pipeline_run.counts`): `feeds` fetched, `feeds_standby` (fallbacks not needed), `feeds_failed`,
`feeds_skipped` (run budget spent: not counted as a failure), **`feeds_dead`** (failing now and no success for
`FEED_DEAD_AFTER_HOURS`, default 6) and `feeds_stale`. A run with a dead feed ends **`PARTIAL`**, and each dead
feed is logged as `DEAD FEED (no success since ...) <url>: <error>`. The `/status` page reads both.

Politeness: at most 2 requests at a time per host, 10 overall; conditional GET (ETag / Last-Modified);
retries with jitter on 429/5xx; `Retry-After` honoured (capped at 30 s) and a 429 pauses the whole host; the
whole fetch has a budget (`FETCH_BUDGET_S`, default 240 s) and feeds not reached are skipped, not failed;
an 8 MB cap per body.

## Article pages: lead, image, paywall, syndicated copies

After storing, each run reads the pages of new articles (`ingest/pages.py`, up to `PAGE_CAP_PER_RUN` = 300 a
run within `PAGE_BUDGET_S` = 120 s, 2 at a time per host, 8 overall, 10 s timeout, 3 MB cap). The database is
the queue: `article.page_fetched_at IS NULL`, own links only (Google redirect links can't be read), newest
first, last 48 h. From one GET it takes, with trafilatura (fast mode):

| Field | From | Note |
|---|---|---|
| `article.lead` | standfirst (`og:description` / JSON-LD) + the start of the body, <= 1000 chars, cut at a sentence end | headline not repeated; never the full body |
| `article.image_url` | `og:image` | site placeholders/logos dropped; a feed image is kept |
| `article.paywalled` | JSON-LD `isAccessibleForFree` | `true` = paywalled; null = the page doesn't say. We store what a paywalled page shows anyway |
| `article.syndicated_of_id` | same lead text as an earlier article of another outlet in the last 72 h | Jaccard of word 3-gram shingles >= 0.5, leads of 40+ words (`ingest/syndication.py`) |

A page is tried once (`page_fetched_at` is set on failure too), except a 429 or 5xx, which the next run
retries; a page starts only if its whole timeout fits in the budget. A bot wall (CAPTCHA page, 401/403/429)
counts against its host: after 3 in a run the host is skipped until the next run. Nothing is bypassed.
The stored URL stays the feed's link (`ingest/urls.py` already strips tracking parameters): moving it to the
page's canonical would break URL dedupe of the next run, and only 1 of 569 pages measured had a different one. Run counts: `pages_read`, `pages_blocked`,
`pages_left` (budget), `leads`, `images_found`, `paywalled`, `syndicated`.

Measured on a real run (local DB, 2026-12-03, two passes of 300): 569 pages read in 25 s, 548 leads (96 %),
average 808 chars; 521 og:images; 99 paywalled (haaretz, themarker, globes); blocked: zman.co.il (403 bot wall),
some n12 pages (CAPTCHA). Lead cleanup drops what trafilatura keeps around the body (section name, headline,
standfirst again, byline, date, photo credit, "טוען..."); 23 of 548 leads still open with a restatement of the
standfirst in the body's own words. No cross-outlet copies in that sample: the closest pairs (e.g. two
rewrites of one IDF statement) are different text, which is right.

**For story grouping:** `lead` is the text beyond the headline (null until read or when unreadable);
`syndicated_of_id` says two outlets ran the same copy (an agency piece or a sister site), which grouping can
treat as one report rather than two independent ones.

## Backfill: the archive before go-live

`zaviot-backfill --from 2026-10-05 --to 2026-12-01 --state-dir <dir>` (`pipeline/src/zaviot_pipeline/backfill/`)
fills past days from the outlets' own sitemap archives and replays them through the live stages.

- **Where articles come from** (`archives.py`): one archive spec per outlet (numbered, monthly or yearly
  sitemap files; walked from the newest file back to the first day). A `<lastmod>` is either the publish time
  or the last edit (`hint="modified"`: ynet, calcalist, 13tv, news1, ha-makom; then a page listed under an
  edit day up to a week later is read too). Haaretz and TheMarker carry the date in the URL. Calcalist and
  13tv refuse the pipeline's browser-like User-Agent from a datacenter and answer `ZaviotBot/1.0`; outlets that
  refuse both (Israel Hayom, INN, Makor Rishon, Geektime, haredim10, zman, davar, Local Call) are left out.
  Globes and sport5 keep only 2-3 days of sitemap: no archive.
- **Each page is read once** (`ingest/pages.py`, 1 request a second per host, 10 s timeout): og:title,
  `article:published_time` (else JSON-LD `datePublished`; a time without a zone is Israel time), lead,
  og:image, paywall. The page's own time decides the day. Pages are kept in `<state-dir>/state.sqlite`.
- **Per Israel day, oldest first**: read the day's pages and embed the new titles (no lock; the model is the
  slow part), write only in the quiet gap between live runs (a live run started under 11 min ago and has finished; else wait up to 20 min for the next one to finish), then
  hold the pipeline's advisory lock only for the writes and the grouping (~1 min; a cron run that finds it
  taken exits LOCKED and the next one is 15 min later): `prepare` (junk, batch dedupe, outlet suffix;
  plus a page-title tail most of an outlet's titles share), skip what the live pipeline already stored
  (URL, or same outlet + title within 36 h), store, page info, syndicated copies, embed, then
  `run_cluster(now=end of day, replay=True)` and prune with the cutoffs a run at the end of that day would use.
  The database never holds more than ~4 days of full rows.
- **Why `ingested_at` stays `now()` for a while**: the live cron's prune settles rows ingested more than 48 h
  ago. Backfilled rows keep `ingested_at = now()` (refreshed at each locked step, so a long or resumed run is
  safe) until the replay has passed them (published before the day's prune cutoff); then
  `ingested_at := published_at`, so the live runs' embed, dedupe and prune treat them as old news. Side
  effect while a row is unsettled (~4 replayed days at a time): the live ingest's same-outlet-same-title
  dedupe (72 h of `ingested_at`) also matches it, so a recurring headline ("מזג האוויר") can be skipped live.
- **Embeds only the day's new rows**, not `run_embed`: at a past `now` that would re-embed every live row whose
  vector the prune already cleared.
- **After the last day** it replays every 24 h up to now, so the backfill joins the live stories.
- Idempotent and resumable: finished days are recorded in the state file; rerun the same command. A sitemap
  that keeps failing stops the run (rerun later) rather than leaving days without it. It stops (exit 2) once
  `pg_database_size` passes `--max-db-mb` (default 250; Neon's hard limit is 512).
- Backfilled stories get no LLM summary (the summarize stage only reads recently active stories): the site
  shows their first headline.

## Coverage report

```
cd pipeline && DATABASE_URL=... uv run zaviot-coverage            # last 24 h
uv run zaviot-coverage --hours 6 --json
```

Per curated outlet: articles stored in the window, split by path (`rss`, `sitemap`, `google_site`,
`google_topic`, `unknown` = rows from before `article.feed_id`), feed states, then every feed that is DEAD,
failing, stale or off with its error or reason. Status `SILENT` = enabled feeds but nothing stored.

## Outlet audit (2026-12-03)

Probed from this project's agent host (OVH, France) and from a GitHub Actions runner (Azure, US; the cron runs
there). Native feeds that answer from both are enabled; the rest go through Google News.

| Outlet | Own feeds used | Google `site:` | Note |
|---|---|---|---|
| ynet | 2 RSS + news sitemap | fallback | sitemap ~450 items / 2 days |
| walla | 3 RSS + news sitemap (`today-all`) | supplement | |
| haaretz | RSS + news sitemap | supplement | |
| kikar | news sitemap | fallback | RSS host `a.kikar.co.il` is disallowed by robots.txt: off |
| srugim, kipa, hidabroot, i24news, one, hamakom | RSS + news sitemap | supplement | i24news moved to i24news.co.il |
| globes | RSS + news sitemap (`google-maps.ashx`) | supplement | |
| zman-israel, sport5, themarker | news sitemap | supplement | |
| n12 (mako) | 5 `rcs.mako.co.il` RSS | supplement | homepage feed 404 since mako moved news to n12.co.il (no feed, no sitemap): off |
| maariv | 2 RSS (20 items each) | supplement (excludes 103fm, sport1 subdomains) | |
| jdn, hamechadesh, mida, geektime | RSS | supplement | jdn/hamechadesh keep only 8-11 items; geektime is 403 from OVH, 200 from Actions |
| israel-hayom | none | primary | RSS 403 (Akamai) from both: off |
| c14 | none | primary | both feeds 403 (Cloudflare challenge) from both: off |
| arutz-7 | none | primary | RSS 403 from Actions (works from OVH): off |
| ice | none | primary | RSS stale (newest item > 24 h): off |
| calcalist, kan, reshet-13, bhol, davar, makor-rishon, chabad-info, haipo, local-call, news1, bizportal | none | primary | 403 (Cloudflare/Akamai) or no feed |
| glz, 103fm, sport1, idf | none | primary | no feed or sitemap; sport1 moved to sport1.maariv.co.il |
| haredim10 | RSS (`ch10.co.il/feed/`, 10 items) | supplement | moved to ch10.co.il (old domain has no DNS); found by the keyword-search measurement below |
| hamodia | none | off | DNS does not resolve and nothing in Google News: no source |

Own feeds miss a lot even when they work: over a 6-hour window, Google News knew 568 articles from outlets
with their own feeds that those feeds did not carry (maariv 79 of 86, n12 74 of 80, arutz-7 48 of 50, jdn 50 of
52; ynet 9 of 68, kikar 3 of 83). That is why the Google `site:` feed is a supplement for most outlets and a
fallback only where the outlet's sitemap already covers nearly everything (ynet, kikar).

### Measured yield (local DB, real runs, 2026-12-03 evening)
Eight runs 15 min apart (19:00-20:45 Israel time), 84-86 feeds each in 8-10 s, one failing feed (geektime,
403 from this host only). After the first run each run stored 37-87 new articles (63 on average, ~98 % from
curated outlets). `zaviot-coverage --hours 3`: 40 of 41 outlets yielded (all but hamodia); in the 100 steady
minutes, 33 outlets did, led by israel-hayom 39, one 26, kipa 25, globes 22, kikar 21, n12 18; the 7 quiet
ones (glz, idf, local-call, news1, mida, hamakom, geektime) post a few items a day. Before this work 10 outlets
had a working feed of their own. Estimated miss rate against Google News: ~0.8 % (keyword measurement below).

### robots.txt
`news.google.com/robots.txt` disallows `/rss` for all agents; Google still publishes these feeds for feed
readers, and the pipeline used its topic feeds before this change. Outlet sitemaps are listed in each outlet's
own robots.txt. Polling volume: about 46 Google requests per 15-minute run.

### Google News keyword searches: not ported (measured)
The old scraper ran 88 Hebrew keyword searches (`צה"ל`, `כנסת`, `כלכלה`, ...) on Google News. Measured on a real
run (2026-12-03, 19:29 Israel time, right after an ingest run; a one-off script ran the results through this pipeline's own
parse, prepare and `store_articles` in a rolled-back transaction), counting items published 20 min to 3 h before:

| | items |
|---|---|
| keyword results in the window (85 of 88 queries answered) | 677 |
| unique after dedupe | 387 |
| already stored | 298 |
| **new, from curated outlets** | **8**: 5 real (globes 1, haaretz 1, calcalist 2, israel-hayom 1), 2 haredim10 (fixed above), 1 bizportal tag page |
| new, from non-curated sites | 81 (small sites; the topic feeds already bring the larger ones) |

Curated outlets stored 664 articles in that window, so the keyword searches would close a ~0.8 % gap at the
cost of 88 more Google requests per run (about 3x today's ~46, raising the risk of Google rate limits on every
other feed). Not worth it; the one real gain, haredim10's new domain, is now a curated feed.

### Not done, and why
- **Decoding Google redirect links** to the outlet's URL (`googlenewsdecoder`): works (needs the `SOCS`
  consent cookie outside the US and `hl/gl/ceid` on the URL) but costs one ~130 KB page per link plus a POST,
  and risks Google's bot check at our volume. Fuzzy same-outlet dedupe covers the duplicate problem instead.
- **Homepage scraping**: every outlet has a feed, a sitemap or Google `site:` coverage.
- **Bypassing bot walls** (headless browsers, residential proxies): not done on purpose.
