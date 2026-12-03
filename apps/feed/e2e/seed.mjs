// Small, deterministic fixture for CI and the e2e smoke test. Needs schema v2 migrated and the outlet
// seed applied (packages/db: `prisma migrate deploy && prisma db seed`). Usage: DATABASE_URL=... node e2e/seed.mjs
// Times are relative to now, so /status reads fresh. Re-runnable: deletes its own rows first.
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const db = new pg.Client({ connectionString: url });
await db.connect();

const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
const ids = async (slugs) => {
  const { rows } = await db.query('select slug, id from source where slug = any($1)', [slugs]);
  const m = Object.fromEntries(rows.map((r) => [r.slug, r.id]));
  for (const s of slugs) if (!m[s]) throw new Error(`outlet ${s} missing: run the outlet seed first`);
  return m;
};
const src = await ids(['haaretz', 'reshet-13', 'ynet', 'n12', 'israel-hayom', 'c14', 'kipa', 'maariv']);

const stories = [
  {
    id: 'e2e-lead',
    title: 'תקיפות חיל האוויר בטהרן ובמתקני גרעין ונפט באיראן',
    topic: 'SECURITY',
    articles: [
      ['haaretz', 'צה״ל תקף בטהרן; צילומי לוויין מעוררים שאלות על היקף הפגיעה', 300],
      ['reshet-13', 'משגרים ומחסני כטב״מים: צה״ל תקף יותר מ־400 מטרות באיראן', 280],
      ['ynet', 'לילה של תקיפות: מתקני נפט ומרכז השידור בטהרן הותקפו', 250],
      ['n12', 'התיעוד מטהרן: פיצוצים במתקן הנפט', 200],
      ['israel-hayom', 'דיווחים: מתקן הגרעין נפגע קשות', 150],
      ['c14', 'תוך מספר דקות: כוחותינו השמידו את רשות השידור בטהרן', 120],
    ],
    summary: (a) => ({
      version: 1,
      title: 'תקיפות חיל האוויר בטהרן',
      model: 'fixture',
      bullets: [
        {
          text: 'חיל האוויר תקף במהלך הלילה מטרות בטהרן, ובהן מתקני נפט ומרכז השידור.',
          article_ids: [a[2], a[3]],
        },
        { text: 'לפי צה״ל הותקפו יותר מ־400 מטרות.', article_ids: [a[1]] },
      ],
      framing: [
        { side: 'LEFT', source_ids: [src.haaretz], angle: 'מדגיש את השאלות על היקף הפגיעה.' },
        { side: 'RIGHT', source_ids: [src.c14], angle: 'מדגיש את מהירות ההשמדה.' },
      ],
    }),
  },
  {
    id: 'e2e-blind',
    title: 'סקר מנדטים: התחזקות לגוש הימין',
    topic: 'POLITICS',
    articles: [
      ['c14', 'סקר: הימין מתחזק אחרי התקיפה', 90],
      ['israel-hayom', 'סקר מנדטים חדש: עלייה לגוש', 80],
      ['kipa', 'הסקר שכולם מדברים עליו', 70],
    ],
  },
  {
    id: 'e2e-plain',
    title: 'רשות התחרות בלמה את המיזוג בשוק התקשורת',
    topic: 'ECONOMY',
    articles: [
      ['ynet', 'רשות התחרות: לא נאשר את המיזוג', 60],
      ['maariv', 'המיזוג נבלם ברשות התחרות', 40],
    ],
  },
];

const flashes = [
  ['n12', 'אזעקות בגליל העליון', 5],
  ['ynet', 'הקבינט יתכנס הערב', 12],
  ['israel-hayom', 'נתניהו ישוחח עם טראמפ', 25],
];

await db.query('begin');
await db.query("delete from article where id like 'e2e-%'");
await db.query("delete from story where id like 'e2e-%'");
await db.query("delete from pipeline_run where id like 'e2e-%'");
for (const s of stories) {
  await db.query(
    `insert into story (id, title, topic, last_activity_at, updated_at) values ($1, $2, $3::topic, now(), now())`,
    [s.id, s.title, s.topic],
  );
  const articleIds = [];
  for (const [i, [slug, title, min]] of s.articles.entries()) {
    const id = `e2e-${s.id}-${i}`;
    articleIds.push(id);
    await db.query(
      `insert into article (id, url, title, title_norm, kind, topic, published_at, ingested_at, source_id, story_id, story_similarity)
       values ($1, $2, $3, normalize_title($3), 'ARTICLE', $4::topic, $5, $5, $6, $7, $8)`,
      [id, `https://example.com/${id}`, title, s.topic, ago(min), src[slug], s.id, i === 3 ? 0.6 : 0.85],
    );
  }
  if (s.summary) {
    await db.query(
      'update story set summary = $2, summary_updated_at = now(), summary_stale = false where id = $1',
      [s.id, JSON.stringify(s.summary(articleIds))],
    );
  }
}
for (const [i, [slug, title, min]] of flashes.entries()) {
  const id = `e2e-flash-${i}`;
  await db.query(
    `insert into article (id, url, title, title_norm, kind, published_at, ingested_at, source_id)
     values ($1, $2, $3, normalize_title($3), 'FLASH', $4, $4, $5)`,
    [id, `https://example.com/${id}`, title, ago(min), src[slug]],
  );
}
await db.query('select refresh_story_stats($1)', [stories.map((s) => s.id)]);
await db.query(
  `insert into pipeline_run (id, started_at, finished_at, status, trigger, counts)
   values ('e2e-run', $1, $2, 'OK', 'ci', '{"fetched": 412, "inserted": 37, "embedded": 37, "stories_new": 3}')`,
  [ago(8), ago(6)],
);
await db.query('commit');
const { rows } = await db.query(
  "select id, source_count, blindspot from story where id like 'e2e-%' order by id",
);
console.log('e2e fixture:', rows);
await db.end();
