# זוויות חדשות · Zaviot Hadashot

**Live: [zaviot.vercel.app](https://zaviot.vercel.app)**: Israeli news from ~41 outlets, grouped into stories, with how
the left, the center and the right covered each one.

![Home page, desktop, light](docs/img/home-desktop.png)

| Story page (phone, dark) | Daily blindspot share card |
|---|---|
| ![Story page on a phone](docs/img/story-mobile-dark.png) | ![Share card](docs/img/og-blindspot.png) |

## What it does

- **Stories, not articles.** A pipeline reads ~41 Israeli outlets every 15 minutes, embeds headlines (bge-m3) and groups
  them into stories with a learned pair model ([docs/methodology.md](docs/methodology.md), [docs/clustering.md](docs/clustering.md)).
- **Coverage bar on every story.** Outlets placed on a left / center / right scale by audience
  ([methodology](https://zaviot.vercel.app/methodology)); the bar is spatial: left is always on the left, even in Hebrew.
- **Story page:** a neutral summary with the outlets behind each sentence (when the free LLM tier wrote one), the same
  event in three headline columns, framing differences, a who-reported-first timeline, ownership, related stories.
- **Blindspots:** stories covered almost only by one side, with a daily shareable card for WhatsApp and Telegram.
- **Archive:** a calendar of past days, one edition per day. **Outlet pages:** how each outlet covers the news.
- **Comes back with you:** "new since your last visit", read marks and a media-diet bar, all in the browser only
  (no accounts, no cookies); installable as an app; cookieless Vercel Web Analytics.
- No outlet images anywhere: headlines and links only, and typographic outlet marks.

## Stack

Next.js 15 (App Router, React 19 Server Components, ISR revalidated by the pipeline), Prisma over Neon Postgres +
pgvector, a Python pipeline on GitHub Actions, Vercel (deploys on every merge to main, previews on PRs). Code:
`apps/feed` (site), `packages/db` (schema), `pipeline/` (ingest, grouping, summaries).

---

# Original plan (February 2026, kept for history)

## זוויות חדשות (New Angles)

Minimalist Israeli news aggregation and analysis platform that shows how different outlets frame the same event. Focused on Hebrew content, transparency, and breaking information bubbles.

---

## 1. Tech Stack

- **Frontend**
  - **Framework**: Next.js (App Router, React Server Components)
  - **Language**: TypeScript
  - **Styling**: Tailwind CSS with a strict, **black & white only** design system (no colors, minimal borders, lots of whitespace)
  - **Runtime**: Vercel (or similar) for fast deployment, edge-friendly APIs for read-only endpoints

- **Backend / API**
  - **Next.js API routes** (or `/app/api` route handlers) for:
    - Ingesting new scraped articles
    - Triggering / exposing clustering and LLM-based analysis
    - Serving read-optimized endpoints for the UI
  - Optional: a separate **FastAPI** or **Node (NestJS)** service later if the ingestion/ML pipeline needs to scale independently.

- **Database & Storage**
  - **Primary DB**: PostgreSQL (via Supabase or managed Postgres)
  - **ORM**: Prisma (strong typing, migrations, easy schema evolution)
  - **Full-text / Search**: Postgres full-text search on Hebrew fields to start; can add Meilisearch / OpenSearch later if needed.

- **Background Jobs**
  - **Queue / Scheduler**: 
    - Early phase: Supabase Scheduled Functions or simple cron jobs (e.g. GitHub Actions, system cron, or a small worker container).
    - Later: a proper queue (e.g. BullMQ/Redis) if scraping & analysis volume grows.

- **Scraping & NLP**
  - **Scraper Runtime**: 
    - Node.js worker (TypeScript) using `playwright` or `puppeteer` for structured sites, plus `cheerio` for DOM parsing.
  - **Hebrew NLP & Clustering** (Python sidecar service is recommended):
    - Python 3.11+ with:
      - `sentence-transformers` / `Haystack` or equivalent for embedding-based clustering.
      - `scikit-learn` (`DBSCAN` / `AgglomerativeClustering` / `HDBSCAN`) for event clustering.
      - Hebrew-capable transformer models (Hebrew BERT / multilingual models) for embeddings.
  - **LLM Integration**:
    - Use an external LLM API (e.g., OpenAI / local Israeli provider) to:
      - Generate an objective event summary.
      - Generate **per-article framing summaries** (“angle”).
    - All LLM calls should be **stateless and idempotent**, with outputs persisted in the DB.

---

## 2. High-Level Architecture

- **Scraper service**
  - Periodically fetches latest articles from configured sources (Ynet, Haaretz, Kan, Channel 14, etc.).
  - Normalizes content into a common `Article` shape.
  - Deduplicates by URL and/or content hash.
  - Pushes data into Postgres (via a small ingestion API or direct DB connection).

- **AI Processing service**
  - Watches for new or updated `Article` records (e.g. via status flags, timestamps, or a simple queue table).
  - Uses embeddings + clustering to group related articles into `Events`.
  - For each `(Event, Article)` pair:
    - Calls LLM to produce:
      - A short, **objective** event summary (shared per event).
      - A **framing summary** per article (what this outlet emphasizes / ignores).
    - Stores outputs in `Summaries` (or `Perspectives`) table.

- **Web frontend**
  - Minimalist, black-and-white interface:
    - Homepage: list of current `Events` (most recent / most impactful).
    - Event page: side‑by‑side article cards per source, each with:
      - Source name & logo (in monochrome).
      - Original headline (Hebrew).
      - Optional key metadata (time, section).
      - LLM-generated 1–3 sentence framing summary.
      - Clear link to the **original article** (new tab).
    - Optional: a neutral, consolidated event summary at top.

---

## 3. Folder Structure

Proposed monorepo layout optimized for a small team and clear separation of concerns:

```text
zaviot_hadashot/
  README.md
  package.json
  pnpm-lock.yaml / yarn.lock
  turbo.json (optional, if using Turborepo)

  apps/
    web/                 # Next.js app (frontend + public API)
      app/               # App Router pages
      components/
      lib/
      styles/
      public/

    scraper/             # Node-based scraper service (TypeScript)
      src/
        config/          # Source definitions (URLs, selectors, RSS, etc.)
        extractors/      # Per-site parsing / normalization
        pipelines/       # Fetch -> parse -> normalize -> persist
        jobs/            # Scheduled jobs / CLI entrypoints
        clients/         # HTTP clients, API clients to backend

    ai-worker/           # Python AI processing service
      src/
        embeddings/      # Embedding models & utilities
        clustering/      # Event clustering logic
        prompts/         # Prompt templates for LLM
        pipelines/       # End-to-end: from new articles to summaries
        db/              # DB access layer

  packages/
    db/                  # Prisma schema & client, DB migrations
      prisma/
        schema.prisma
      src/
        index.ts         # Re-export Prisma client
        models/          # Typed helpers for domain entities

    shared-types/        # Shared TypeScript types (Article, Event, Source, Summary)
      src/

  infra/
    docker/              # Dockerfiles for scraper, ai-worker, web
    k8s/ / compose/      # Optional orchestration manifests
    scripts/             # Deploy, migration, maintenance scripts
```

This gives:
- **Clear separation** between scraping, AI processing, and web UI.
- **Shared DB layer** via `packages/db`.
- **Shared domain types** across web + scraper.

---

## 4. Database Schema (Conceptual)

### 4.1 Entities

- **Sources**
  - Represents an outlet (Ynet, Haaretz, etc.).
  - Contains metadata needed for scraping and display.

- **Articles**
  - Raw normalized items from sources (headline, URL, body, publish time).
  - Linked to a single `Source`.

- **Events**
  - Clusters of related articles that describe the same underlying news event.
  - Created/updated by the AI processing pipeline.

- **EventArticles** (join table)
  - Many-to-many join between `Events` and `Articles`.
  - Allows an article to belong to multiple events if needed (edge cases).

- **Summaries**
  - LLM-generated text summaries.
  - Supports per-event and per-article perspectives.
  - Transparent: always links back to the `Article` (and via that, to the `Source` and original URL).

### 4.2 Suggested Tables & Fields

#### `sources`
- **id** (PK, UUID)
- **name** (text, e.g. "Ynet")
- **slug** (text, unique, e.g. "ynet")
- **homepage_url** (text)
- **logo_url** (text, optional, monochrome version in assets)
- **rss_feed_url** (text, optional)
- **language** (text, default "he")
- **bias_notes** (text, optional, for internal use later)
- **created_at** (timestamptz, default now)
- **updated_at** (timestamptz)

#### `articles`
- **id** (PK, UUID)
- **source_id** (FK → `sources.id`)
- **external_id** (text, optional; e.g. site-specific id or GUID)
- **url** (text, unique)
- **title** (text, Hebrew headline)
- **subtitle** (text, optional)
- **author** (text, optional)
- **section** (text, optional; e.g. politics, security)
- **published_at** (timestamptz, indexed)
- **scraped_at** (timestamptz, indexed)
- **content_html** (text, optional)
- **content_plain** (text, optional, normalized body text)
- **language** (text, default "he")
- **hash** (text, optional; for deduplication based on content)
- **status** (enum: `raw` | `processed` | `failed`, default `raw`)
- **created_at** (timestamptz, default now)
- **updated_at** (timestamptz)

Indexes:
- `idx_articles_source_published` on (`source_id`, `published_at`)
- `idx_articles_status` on (`status`)

#### `events`
- **id** (PK, UUID)
- **title** (text, a neutral, human-readable description of the event; may be LLM-generated)
- **description** (text, optional longer neutral description)
- **first_seen_at** (timestamptz, indexed)
- **last_updated_at** (timestamptz, indexed)
- **cluster_id** (text, optional; ID from clustering algorithm)
- **status** (enum: `draft` | `active` | `archived`, default `active`)
- **created_at** (timestamptz, default now)
- **updated_at** (timestamptz)

Indexes:
- `idx_events_first_seen` on (`first_seen_at`)
- `idx_events_last_updated` on (`last_updated_at`)

#### `event_articles`
- **event_id** (FK → `events.id`, part of PK)
- **article_id** (FK → `articles.id`, part of PK)
- **relevance_score** (numeric, optional; from clustering similarity)
- **created_at** (timestamptz, default now)

Composite PK:
- (`event_id`, `article_id`)

#### `summaries`
- **id** (PK, UUID)
- **event_id** (FK → `events.id`, nullable depending on type)
- **article_id** (FK → `articles.id`, nullable depending on type)
- **summary_type** (enum: `event_overview` | `article_angle`)
- **language** (text, default "he")
- **model_name** (text; which LLM produced this)
- **prompt_version** (text; for tracking changes to prompt templates)
- **summary_text** (text; the actual generated content)
- **tokens_used** (int, optional; for cost tracking)
- **created_at** (timestamptz, default now)

Recommended constraints:
- For `summary_type = 'article_angle'`: `article_id` NOT NULL.
- For `summary_type = 'event_overview'`: `event_id` NOT NULL.

Indexes:
- `idx_summaries_event_type` on (`event_id`, `summary_type`)
- `idx_summaries_article_type` on (`article_id`, `summary_type`)

#### (Optional) `processing_jobs`
- **id** (PK, UUID)
- **job_type** (enum: `scrape`, `cluster`, `summarize`)
- **status** (enum: `pending` | `running` | `succeeded` | `failed`)
- **payload** (jsonb; arguments, e.g. article IDs)
- **error** (text, optional)
- **created_at** (timestamptz)
- **updated_at** (timestamptz)

---

## 5. Transparency Principles

- **Every summary must link back to the original source.**
  - UI: each article card shows a clear "Read on {Source}" link using the stored `articles.url`.
  - DB: summaries are always tied to `article_id` (or `event_id` + an aggregated list of article links).
- **No hidden editorial logic**:
  - Persist which model and prompt version generated each summary (`model_name`, `prompt_version`).
  - Keep the raw article content (`content_plain`) to allow future audits.
- **Minimalist UI, no clickbait features**:
  - No infinite animations, carousels, or attention traps.
  - Focus on: event, outlets, angles, and links.

---

## 6. Project Roadmap (Phase 0 → MVP)

### Phase 0 – Architecture & Foundations (current)
- **Define architecture & tech stack** (this document).
- **Finalize data model** for `sources`, `articles`, `events`, `event_articles`, `summaries`.
- **Set up repo structure** (`apps/`, `packages/`, `infra/`).
- **Decide on hosting** (e.g., Supabase + Vercel).

### Phase 1 – Data & Scraping MVP
- **Implement DB schema** using Prisma migrations.
- **Seed `sources`** table with initial Israeli outlets.
- **Implement basic scraper**:
  - RSS-based where available.
  - Simple HTML extraction (title, URL, publish date, body).
- **Ingestion API** or direct DB writes from scraper.
- **Admin/debug views** (CLI or minimal internal pages) to inspect raw articles.

### Phase 2 – Clustering & Event Model
- **Set up AI worker (Python)**:
  - Implement embeddings for Hebrew content.
  - Implement clustering to group articles into events.
- **Define event lifecycle**:
  - How new articles get added to existing events vs. new events.
  - Update `events.first_seen_at` / `last_updated_at`.
- **Persist `event_articles`** and update `events` table accordingly.

### Phase 3 – LLM Summarization & Angles
- **Design prompt templates** for:
  - Neutral event overviews.
  - Per-article framing summaries (angle, emphasis, omissions).
- **Integrate LLM API**:
  - Implement robust retry, timeout, and rate limiting.
  - Store outputs in `summaries` with `model_name` and `prompt_version`.
- **Quality iteration loop**:
  - Manually review outputs on real data.
  - Adjust prompts and constraints for neutrality and clarity.

### Phase 4 – Minimalist Web MVP
- **Implement Next.js UI**:
  - Homepage: list of recent events.
  - Event page: grid/list of sources with article angles.
  - Strict black/white design system.
- **Add transparency affordances**:
  - Per-article “read original” links.
  - Information about how summaries are generated (small explainer section).
- **Basic filters**:
  - Filter by source, date range, and category (if available).

### Phase 5 – Hardening & Iteration
- **Monitoring & logging** for scraper and AI worker.
- **Error handling & retries** for scraping and LLM calls.
- **Performance tuning** of queries and indexes.
- **User feedback loop**:
  - Capture examples of bad clustering or biased summaries for manual correction.
  - Potential internal tools for merging/splitting events.

---

## 7. Next Steps

- Confirm this architecture and schema.
- Lock in the specific hosting/providers (e.g., Supabase + Vercel + a small VM for AI worker).
- Generate the Prisma schema and initial migrations.
- Scaffold the Next.js app (`apps/web`) and basic API routes.

