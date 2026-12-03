# Pipeline → site refresh: the end-to-end check

How the site learns about new stories without a rebuild, and how to check it locally. The contract is in
[ADR 0005](decisions/0005-pipeline-runs.md): after an `OK` or `PARTIAL` run the pipeline POSTs a signed body to
`/api/revalidate`, which calls `revalidatePath('/', 'layout')` and refreshes every cached page.

## Run it

Both sides use the same database and the same secret.

```sh
# 1. The site, production build (any local schema-v2 database; never production)
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54331/zaviot_v2 REVALIDATE_SECRET=local-secret
npm run build --workspace=@zaviot/feed
(cd apps/feed && npx next start -p 3471) &   # in the background: the steps below use the same shell

# 2. Before: a page that only on-demand revalidation can change. /methodology is cached for a year
#    (s-maxage=31536000), and its top bar shows the story count and "עודכן HH:MM".
curl -s localhost:3471/methodology | grep -o 'עודכן [0-9:]*'

# 3. The pipeline, pointed at the site
cd pipeline && DATABASE_URL=$DATABASE_URL REVALIDATE_URL=http://127.0.0.1:3471/api/revalidate \
  REVALIDATE_SECRET=local-secret uv run zaviot-pipeline run --no-summaries
#    log: "revalidate -> HTTP 200"

# 4. After: the first request re-renders (x-nextjs-cache: MISS) with the new count and time
curl -s localhost:3471/methodology | grep -o 'עודכן [0-9:]*'
```

## Result (2026-12-03, local, `zaviot_v2`)

| | Before the run | After the run |
|---|---|---|
| Pipeline | | `OK`, 39 articles added, 23 stories created, 15 grown; `revalidate -> HTTP 200` |
| `/methodology` top bar (cached for a year) | 164 stories · updated 18:22 | **175 stories · updated 18:38**, `x-nextjs-cache: MISS`, then `HIT` |
| Home page | 31 story links | 3 new stories that reached two outlets in this run (their second article came in during the run), no rebuild |

Notes:
- The home page lists only stories with two or more outlets, so a story with one article appears on its own page
  (`/story/<id>`, rendered on first request) but not on the home page until a second outlet covers it.
- Pages that use ISR (home, topics, stories: 5 minutes; mivzakim: 2) would also refresh on their own timer.
  `/methodology` has no timer, so its change above shows the signed call works.
- A wrong signature gets 401 (503 when the site has no secret), and the pipeline still finishes `OK`: refresh is
  best effort. With no `REVALIDATE_URL` or `REVALIDATE_SECRET` the pipeline sends nothing.
