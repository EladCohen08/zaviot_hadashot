import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// DIRECT_URL (non-pooled) is used for migrations; DATABASE_URL is the fallback.
// `prisma generate` / `validate` / `migrate diff --from-empty` don't connect, but Prisma 7 still needs a
// datasource for them (with none, `migrate diff` silently prints nothing), hence the placeholder.
const url =
  process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? 'postgresql://unset@localhost:5432/unset';
const shadowDatabaseUrl = process.env.SHADOW_DATABASE_URL;

export default defineConfig({
  schema: './prisma/schema.prisma',
  migrations: {
    path: './prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: { url, ...(shadowDatabaseUrl ? { shadowDatabaseUrl } : {}) },
});
