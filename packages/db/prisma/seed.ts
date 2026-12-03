// Seed / upsert the outlet registry and feeds (prisma/seed-data.ts). Idempotent; run with
//   DIRECT_URL=postgresql://... npx prisma db seed
// On a fresh DB it inserts the outlets. On a DB migrated from v1 it adopts the existing source rows that
// match an outlet's slug, name or aliases (case-insensitive): the best match becomes the outlet's row,
// the articles and feeds of the other matches move to it, and those rows stay as uncurated sources.
// Finally it recomputes every story's coverage counts (lean labels may have changed).
import { randomUUID } from 'node:crypto';
import 'dotenv/config';
import pg from 'pg';
import { AGGREGATOR_FEEDS, GOOGLE_PRIORITY, googleSiteFeedUrl, OUTLETS, type OutletSeed } from './seed-data';

async function upsertOutlet(db: pg.PoolClient, o: OutletSeed): Promise<{ id: string; merged: number }> {
  const names = [o.name, ...o.aliases].map((n) => n.toLowerCase());
  const { rows: matches } = await db.query<{ id: string; name: string }>(
    `SELECT s.id, s.name
       FROM source s
      WHERE s.slug = $1 OR lower(s.name) = ANY ($2::text[])
      ORDER BY (s.slug = $1) DESC, (SELECT count(*) FROM article a WHERE a.source_id = s.id) DESC, s.id`,
    [o.slug, names],
  );

  let id: string;
  const others = matches.slice(1).map((m) => m.id);
  const oldNames = matches.map((m) => m.name).filter((n) => n !== o.name);
  if (matches.length > 0) {
    id = matches[0].id;
  } else {
    id = randomUUID();
    await db.query(`INSERT INTO source (id, slug, name, curated) VALUES ($1, $2, $3, true)`, [
      id,
      `tmp-${id}`,
      `tmp-${id}`,
    ]);
  }

  // Free the slug and name if a row outside this outlet's matches holds them (cannot be a match for
  // the name, but a v1 row may own the slug), and rename merged rows that hold the display name.
  await db.query(`UPDATE source SET slug = slug || '-' || left(md5(id), 6) WHERE slug = $1 AND id <> $2`, [
    o.slug,
    id,
  ]);
  await db.query(`UPDATE source SET name = name || ' [→' || $1 || ']' WHERE name = $2 AND id <> $3`, [
    o.slug,
    o.name,
    id,
  ]);

  if (others.length > 0) {
    await db.query(`UPDATE article SET source_id = $1 WHERE source_id = ANY ($2::text[])`, [id, others]);
    await db.query(`UPDATE source_feed SET source_id = $1 WHERE source_id = ANY ($2::text[])`, [id, others]);
    await db.query(`UPDATE source SET curated = false, updated_at = now() WHERE id = ANY ($1::text[])`, [
      others,
    ]);
  }

  const aliases = [...new Set([...o.aliases, ...oldNames])];
  await db.query(
    `UPDATE source
        SET slug = $2, name = $3, aliases = $4, domain = $5, homepage_url = $6, lean = $7::lean,
            sector = $8::sector, owner = $9, lean_citation = $10, curated = true, updated_at = now()
      WHERE id = $1`,
    [id, o.slug, o.name, aliases, o.domain, `https://${o.domain}/`, o.lean, o.sector, o.owner, o.citation],
  );

  const feeds: {
    url: string;
    type: 'RSS' | 'SITEMAP' | 'GOOGLE_NEWS';
    kind: string;
    priority: number;
    enabled: boolean;
    reason: string | null;
  }[] = (o.feeds ?? []).map((f, i) => ({
    url: f.url,
    type: f.type ?? 'RSS',
    kind: f.articleKind,
    priority: f.priority ?? i,
    enabled: f.enabled ?? true,
    reason: f.enabled === false ? (f.disabledReason ?? 'disabled in seed') : null,
  }));
  const google = o.google ?? 'supplement';
  feeds.push({
    url: googleSiteFeedUrl(o),
    type: 'GOOGLE_NEWS',
    kind: 'ARTICLE',
    priority: google === 'off' ? GOOGLE_PRIORITY.fallback : GOOGLE_PRIORITY[google],
    enabled: google !== 'off',
    reason: google === 'off' ? (o.googleOffReason ?? 'off in seed') : null,
  });
  for (const f of feeds) {
    await db.query(
      `INSERT INTO source_feed (id, source_id, url, type, article_kind, priority, enabled, disabled_reason)
       VALUES ($1, $2, $3, $4::feed_type, $5::article_kind, $6, $7, $8)
       ON CONFLICT (url) DO UPDATE
         SET source_id = EXCLUDED.source_id, type = EXCLUDED.type, article_kind = EXCLUDED.article_kind,
             priority = EXCLUDED.priority, enabled = EXCLUDED.enabled,
             disabled_reason = EXCLUDED.disabled_reason, updated_at = now()`,
      [randomUUID(), id, f.url, f.type, f.kind, f.priority, f.enabled, f.reason],
    );
  }
  // A feed of this outlet that the seed no longer lists (an old URL) is switched off, not left running.
  await db.query(
    `UPDATE source_feed
        SET enabled = false, disabled_reason = 'not in the outlet seed (packages/db/prisma/seed-data.ts)',
            updated_at = now()
      WHERE source_id = $1 AND enabled AND url <> ALL ($2::text[])`,
    [id, feeds.map((f) => f.url)],
  );
  return { id, merged: others.length };
}

async function main(): Promise<void> {
  const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Set DIRECT_URL (or DATABASE_URL)');
  const pool = new pg.Pool({ connectionString });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    let merged = 0;
    for (const o of OUTLETS) merged += (await upsertOutlet(db, o)).merged;

    // An outlet dropped from the seed keeps its rows and articles but stops being fetched.
    await db.query(
      `UPDATE source_feed f
          SET enabled = false, disabled_reason = 'outlet not in the seed (packages/db/prisma/seed-data.ts)',
              updated_at = now()
         FROM source s
        WHERE s.id = f.source_id AND s.curated AND f.enabled AND s.slug <> ALL ($1::text[])`,
      [OUTLETS.map((o) => o.slug)],
    );

    for (const url of AGGREGATOR_FEEDS) {
      await db.query(
        `INSERT INTO source_feed (id, source_id, url, type, article_kind, priority)
         VALUES ($1, NULL, $2, 'GOOGLE_NEWS', 'ARTICLE', 100)
         ON CONFLICT (url) DO NOTHING`,
        [randomUUID(), url],
      );
    }

    const {
      rows: [{ n }],
    } = await db.query<{ n: number }>(
      `SELECT coalesce(refresh_story_stats(array_agg(id)), 0) AS n FROM story`,
    );
    await db.query('COMMIT');
    console.log(
      `seed: ${OUTLETS.length} outlets (${merged} alias rows folded in), ` +
        `${AGGREGATOR_FEEDS.length} aggregator feeds, ${n} stories recounted`,
    );
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    db.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
