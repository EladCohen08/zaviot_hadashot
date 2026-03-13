# Zaviot Feed — Ground News–style feed

Next.js (Tailwind) app that shows stories from the Zaviot DB in a card-based, mobile-first layout.

## What’s implemented

- **Data**
  - Fetches from `Story` table ordered by `created_at` descending.
  - Each story includes linked `Article` rows and their `Source`.
- **Story card**
  - **Image:** Placeholder (Unsplash). *Not implemented: `top_image_url` on Article — add a column and use “first article’s image” when ready.*
  - **Title:** Uses `Story.title` (representative/AI-generated).
  - **Source badges:** One pill per article with source name + favicon (Google Favicon API).
  - **Link preview bubble:** Hover/focus on a source pill shows a tooltip with article title, description, and date.
  - **Summary:** Dedicated area; if `Story.summary` is null, shows “Generating summary...”.
  - **Source distribution:** Horizontal bar with segments per source (counts), plus a short legend.
- **Layout:** Responsive grid (1 col mobile, 2 tablet, 3 desktop), RTL for Hebrew, clean cards with hover.

## What’s not implemented

- **`top_image_url`:** Not in the DB. When you add it to `Article`, use the first article’s `top_image_url` in `StoryCard` instead of the placeholder.
- **Representative article logic:** Title is taken from `Story.title` only. If you want “representative” = one chosen article, add that field or logic and switch the card title to it.
- **Auth / realtime:** No auth or live updates.

## How to run

1. **From repo root**, install and generate Prisma (if not already):
   ```bash
   npm install
   cd packages/db && npx prisma generate && cd ../..
   ```

2. **Set env for the feed app.** From repo root:
   ```bash
   cp apps/feed/.env.example apps/feed/.env.local
   ```
   Then edit `apps/feed/.env.local` and set `DATABASE_URL` (same as in root `.env`), e.g.:
   ```bash
   DATABASE_URL="postgresql://..."
   ```

3. **Start the feed app** (from repo root):
   ```bash
   npm run dev --workspace=@zaviot/feed
   ```
   Or from `apps/feed`:
   ```bash
   npm run dev
   ```

4. Open **http://localhost:3001** in the browser.

## Scripts (from repo root)

- **`npm run feed`** or **`npm run dev --workspace=@zaviot/feed`** — dev server at **http://localhost:3001** (recommended).
- `npm run build --workspace=@zaviot/feed` — production build (if you see a React `useContext` error during build, use dev mode or deduplicate React in the monorepo).
- `npm run start --workspace=@zaviot/feed` — run production server (after build).
