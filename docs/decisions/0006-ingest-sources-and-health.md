# 0006. Ingest: sitemaps + Google `site:` feeds per outlet, feed health, dead feeds make a run PARTIAL

Date: 2026-12-03 · Status: accepted

## Context
Of 41 curated outlets, 13 had a feed; 3 of those failed every run (c14 403, mako 404, Israel Hayom 403). The
rest of the outlets appeared only when a Google News topic feed happened to list them. RSS feeds that worked
carried 10-30 items, and a feed that died showed only as a counter.

How others do it: Google News crawls publisher sitemaps and RSS and asks publishers for a news sitemap (all
articles of the last 2 days); Ground News and NewsAPI-style services combine publisher feeds, sitemaps and
crawling; Feedly-style readers poll with conditional GET and track per-feed health. From our host and from
GitHub Actions, 16 outlets answer 403 (Cloudflare/Akamai bot walls) to any non-browser client.

## Decision
- Three feed types per outlet: own RSS, own Google News sitemap (`feed_type SITEMAP`), and a Google News
  `site:<domain> when:3h` search (`GOOGLE_NEWS` with a `source_id`). The search is always on (priority 50) for
  outlets whose own feeds miss articles, and a fallback (priority 100) where the sitemap is near-complete.
- A Google copy of an outlet's article is the same article when the outlet matches and title trigram
  similarity is >= 0.6; the outlet's own link wins.
- Feed health per feed (`last_item_count`, `last_item_at`, `disabled_reason` added). A feed failing for 6 hours
  is DEAD: logged by URL, counted (`feeds_dead`) and the run ends PARTIAL. A broken feed that can't be fixed is
  kept in the seed, disabled, with its reason.
- A fetch budget per run; 429 pauses the host and `Retry-After` is honoured.
- No bot-wall circumvention, no Google link decoding (cost and bot-check risk; see docs/ingest.md).

## Consequences
- 40 of 41 outlets yield articles (hamodia's site is gone); the 3 failing outlets are covered through Google.
- Google-only outlets have redirect links and no lede; lead extraction cannot fetch their pages either.
- We depend on Google News RSS, which robots.txt disallows for automated agents (a decision for the owner).
- `zaviot-coverage` prints per-outlet yield by path and every feed needing attention.
