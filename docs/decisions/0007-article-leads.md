# 0007. Article pages: a ~1000-char lead, og:image and paywall flag; syndicated copies marked

Date: 2026-12-03 · Status: accepted

## Context
Story grouping and summaries had only the headline: sitemap and Google items carry no text, and RSS
descriptions are often a teaser or empty. Images came from a capped og:image pass that fetched the page and
kept nothing else. Agency copy (the same text under two outlets) looked like two independent reports.

Options for body text: readability-lxml, newspaper4k, goose3, trafilatura. trafilatura has the best F1 of the
general extractors on trafilatura's own evaluation (0.926 vs readability 0.853, newspaper4k 0.803) and on the
ScrapingHub article-extraction benchmark (0.958 vs 0.922 / 0.949); Fundus scores higher but needs a parser per
publisher. In fast mode it took 7-58 ms on our Hebrew pages, and returns og:description and og:image from
the same parse.

## Decision
- One GET per new own-outlet article (not Google redirect links), trafilatura fast mode. Store a lead only:
  the standfirst then the body's start, <= 1000 chars, cut at a sentence end. Never the full body (size, and a
  paywalled page shows only the start anyway). `paywalled` from JSON-LD `isAccessibleForFree`.
- `page_fetched_at` is the queue: 300 pages and 120 s per run, newest first, 48 h back; failures are marked
  tried and not retried (429/5xx are retried; a page starts only with its whole timeout in the budget).
- Bot walls are respected: 3 blocks from a host in a run and the host waits for the next run.
- The stored URL is never moved to the page's canonical: the feed's link is the dedupe key of later runs
  (1 of 569 measured pages had a different canonical).
- Syndication: word 3-gram shingle Jaccard >= 0.5 between leads of 40+ words, another outlet, within 72 h:
  the later one gets `syndicated_of_id`, also when the original is read after its copy. Grouping (owned
  elsewhere) decides what to do with it.

## Consequences
- Grouping and summaries can use `article.lead` (schema comment + docs/ingest.md say so).
- About 300 extra GETs per run spread over ~25 hosts, 2 at a time per host.
- Google-only outlets (bot-walled) still have no lead; nothing is bypassed.
