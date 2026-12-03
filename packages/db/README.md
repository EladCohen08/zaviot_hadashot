# @zaviot/db

Schema v2 (Prisma 7 + Postgres 17 with pgvector and pg_trgm), its one migration history, and the outlet seed.
Why it looks like this: [ADR 0003](../../docs/decisions/0003-schema-v2.md).

| Task                                        | Command (from `packages/db`, with `DIRECT_URL` set) |
| ------------------------------------------- | --------------------------------------------------- |
| Build a fresh database                      | `npx prisma migrate deploy && npx prisma db seed`   |
| Migrate a v1 database (the March 2026 dump) | `scripts/migrate-v1-to-v2.sh && npx prisma db seed` |
| Check schema vs migrations                  | `SHADOW_DATABASE_URL=... scripts/check-drift.sh`    |
| Typecheck                                   | `npm run typecheck`                                 |

Shared SQL (defined in the baseline migration; call it, don't re-implement it):

- `normalize_title(title)`: the dedup key for `article.title_norm`.
- `refresh_story_stats(ARRAY[story_ids])`: recomputes counts, coverage by lean, first source and blindspot.

Local Postgres with pgvector: `docker run -d -p 127.0.0.1:54331:5432 -e POSTGRES_PASSWORD=postgres pgvector/pgvector:pg17`.
