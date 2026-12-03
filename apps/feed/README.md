# @zaviot/feed — the website

Next.js 15 (App Router, React Server Components, ISR), RTL Hebrew, "Ink & Paper" design.
Every page is server-rendered from Postgres and cached; the browser gets HTML plus ~5 KB of page JS
(theme toggle, share, the localStorage-only reading diet).

## Layout

| Path                                        | What                                                                                                |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `lib/queries.ts`                            | The only DB access. Explicit `select`s (no embeddings ever leave the DB), returns DTOs.             |
| `lib/view.ts`, `lib/lean.ts`, `lib/feed.ts` | Pure mappers and rules (coverage, blindspot, contrast headlines, summary parsing). Unit-tested.     |
| `lib/types.ts`                              | The DTOs pages and components see.                                                                  |
| `components/`                               | `ui/` (lean bar, chips), `story/` (rows, lead, story sections), `site/` (header, nav, theme, diet). |
| `app/`                                      | Routes. `globals.css` holds the design tokens (light + dark) and all styles.                        |
| `e2e/`                                      | Playwright smoke test and its fixture seed.                                                         |

## Run it

```bash
# a v2 database: see packages/db/README.md (migrate deploy + db seed)
echo 'DATABASE_URL=postgresql://...' > apps/feed/.env.local
npm run dev --workspace=@zaviot/feed          # http://localhost:3002
```

## Checks (what CI runs, `.github/workflows/ci-web.yml`)

```bash
cd apps/feed
npm run lint && npm run typecheck && npm test && npm run build
DATABASE_URL=... node e2e/seed.mjs && npm run e2e   # needs a migrated + seeded DB
```

## Contracts with the pipeline

**Refresh after a run**: `POST /api/revalidate`

```
body:                {"ts": <unix seconds>}     (other keys are ignored)
X-Zaviot-Signature:  sha256=<hex HMAC-SHA256(REVALIDATE_SECRET, raw body)>
```

200 refreshes every cached page. 401 means a bad signature or a `ts` more than 5 minutes off; 409 means the
same signed body was already used (send a fresh `ts` each call); 503 means
`REVALIDATE_SECRET` is not set. Python:
`hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()`.

**Uptime**: `GET /api/health` returns 200 when the DB answers and the last `OK`/`PARTIAL` pipeline run finished
within `HEALTH_MAX_AGE_MIN` (default 60), else 503. The JSON shows which.

| Env                  | Used by                                                              |
| -------------------- | -------------------------------------------------------------------- |
| `DATABASE_URL`       | every page                                                           |
| `REVALIDATE_SECRET`  | `/api/revalidate` (same value as the pipeline's `REVALIDATE_SECRET`) |
| `HEALTH_MAX_AGE_MIN` | `/api/health` (optional)                                             |
| `SITE_URL`           | absolute URLs in metadata (optional)                                 |
