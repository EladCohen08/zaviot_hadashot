# ADR 0004: TypeScript tooling and base CI

Status: accepted (2026-12-03)

## Decision

- **Biome** (one binary) lints and formats TypeScript, JSON and Markdown; config in `biome.json` at the
  root. It replaces the deprecated `next lint` (no ESLint config existed) and Prettier. Python uses Ruff.
- **Node 24** (`.nvmrc`), the active LTS. **npm workspaces** stay for now: switching to pnpm would touch
  every lane's lockfile at once; revisit when the lanes have merged.
- **One workflow per lane:** `ci-base.yml` (this ADR), `ci-web.yml`, `ci-pipeline.yml`. Each lane edits
  only its own file.
- `ci-base.yml` on every PR and on `main`: `npm ci`, Biome on the files it owns (`packages/db`, root
  config, its ADRs), `prisma generate`, `tsc` on `packages/db`, then on a `pgvector/pgvector:pg17` service:
  `prisma migrate deploy` on an empty database, the seed run twice (row counts must not change), and
  `scripts/check-drift.sh` (schema vs migrations).
- Other lanes run `npx biome ci <their dirs>` in their own workflow, with the shared config.

## Not in base CI

The v1 → v2 data migration needs the production dump, which is not in git; it was checked by hand on a
copy (row counts equal) and is a one-off.
