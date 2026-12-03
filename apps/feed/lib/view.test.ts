import { describe, expect, it } from 'vitest';
import { arrangeFeed } from './feed';
import { cleanOwner, parseLean, toOutlet } from './outlets';
import {
  cleanArticles,
  parseSummary,
  pickContrast,
  type RawStory,
  summaryContext,
  toStoryDetail,
  toStoryListItem,
} from './view';

const SRC = {
  hayom: {
    id: 'hayom',
    name: 'ישראל היום',
    slug: 'israel-hayom',
    lean: 'RIGHT',
    owner: 'Adelson family',
    sector: 'GENERAL',
  },
  ynet: {
    id: 'ynet',
    name: 'ynet',
    slug: 'ynet',
    lean: 'CENTER',
    owner: 'Yedioth Ahronoth Group (Mozes family)',
    sector: 'GENERAL',
  },
  haaretz: {
    id: 'haaretz',
    name: 'הארץ',
    slug: 'haaretz',
    lean: 'LEFT',
    owner: 'Haaretz Group (Schocken family)',
    sector: 'GENERAL',
  },
  r13: { id: 'r13', name: 'רשת 13', slug: 'reshet-13', lean: 'CENTER_LEFT', owner: null, sector: 'GENERAL' },
  gn: { id: 'gn', name: 'Google News', slug: 'google-news', lean: null, owner: null, sector: null },
  local: { id: 'local', name: 'חדשות מבזק לייב', slug: 'mivzak-live', lean: null, owner: null, sector: null },
} as const;

const art = (
  id: string,
  src: keyof typeof SRC,
  title: string,
  at: string | null,
  extra: Record<string, unknown> = {},
) => ({
  id,
  title,
  url: `https://example.com/${id}`,
  publishedAt: at,
  topic: 'SECURITY',
  source: SRC[src],
  ...extra,
});

const ronArad: RawStory = {
  id: 's1',
  title: 'מבצע צה״ל בלבנון לאיתור שרידיו של רון ארד',
  lastActivityAt: '2026-03-07T05:40:00Z',
  summary: null,
  articles: [
    art('a3', 'ynet', 'דיווחים בלבנון: 29 נהרגו בחילופי אש', '2026-03-07T02:07:00Z'),
    art('a1', 'hayom', 'דיווחים: צה״ל פעל בעומק לבנון', '2026-03-06T18:37:00Z'),
    art('a4', 'haaretz', 'צה״ל: חיפשנו את גופתו אך לא הצלחנו לאתרה', '2026-03-07T03:46:00Z'),
    art('a2', 'gn', 'proxy item', '2026-03-06T18:00:00Z'),
    art('a5', 'ynet', 'עוד כתבה של ynet', '2026-03-07T05:40:00Z', { storySimilarity: 0.61 }),
    art('a6', 'local', 'פיקוד העורף: צבע אדום', null),
  ],
};

describe('outlets', () => {
  it('folds the 5-point lean onto 3 columns like the DB blindspot rule', () => {
    expect(['LEFT', 'CENTER_LEFT', 'CENTER', 'CENTER_RIGHT', 'RIGHT', null].map(parseLean)).toEqual([
      'left',
      'left',
      'center',
      'right',
      'right',
      null,
    ]);
  });
  it('hides the seed’s internal verify notes', () => {
    expect(cleanOwner('Globes Publisher Itonut (verify current owner)')).toBe('Globes Publisher Itonut');
    expect(
      cleanOwner('Reshet Media (Len Blavatnik / Access Industries, verify after the 2026 takeover bid)'),
    ).toBe('Reshet Media (Len Blavatnik / Access Industries)');
    expect(cleanOwner(null)).toBeNull();
  });
  it('labels sectors in Hebrew and hides GENERAL', () => {
    expect(toOutlet({ id: 'x', name: 'כיכר השבת', sector: 'HAREDI' }).sector).toBe('חרדי');
    expect(toOutlet({ id: 'x', name: 'ynet', sector: 'GENERAL' }).sector).toBeNull();
  });
});

describe('cleanArticles', () => {
  it('drops non-publishers and sorts oldest first, undated last', () => {
    expect(cleanArticles(ronArad.articles).map((a) => a.id)).toEqual(['a1', 'a3', 'a4', 'a5', 'a6']);
  });
});

describe('toStoryListItem', () => {
  const s = toStoryListItem(ronArad);
  it('counts distinct real outlets by lean', () => {
    expect(s.coverage).toEqual({ left: 1, center: 1, right: 1, unrated: 1, total: 4 });
    expect(s.articleCount).toBe(5);
  });
  it('knows who was first and when', () => {
    expect(s.firstOutlet?.name).toBe('ישראל היום');
    expect(s.firstAt).toBe('2026-03-06T18:37:00.000Z');
    expect(s.updatedAt).toBe('2026-03-07T05:40:00.000Z');
  });
  it('derives the topic from articles when the story has none', () => {
    expect(s.topic).toBe('security');
    expect(toStoryListItem({ ...ronArad, topic: 'POLITICS' }).topic).toBe('politics');
  });
  it('computes the blindspot when the row has no stored value', () => {
    expect(s.blindspot).toBeNull();
  });
  it('reads the stored v2 blindspot enum (FOR_LEFT = covered by the right)', () => {
    expect(toStoryListItem({ ...ronArad, blindspot: 'FOR_LEFT' }).blindspot).toBe('right');
    expect(toStoryListItem({ ...ronArad, blindspot: 'FOR_RIGHT' }).blindspot).toBe('left');
    expect(toStoryListItem({ ...ronArad, blindspot: null }).blindspot).toBeNull();
  });
  it('never passes through raw columns such as embeddings', () => {
    const leaky = { ...ronArad, embedding: [0.123, 0.456], centroid: 'x' } as unknown as RawStory;
    const json = JSON.stringify(toStoryListItem(leaky));
    expect(json).not.toMatch(/embedding|centroid|0\.123/);
  });
});

describe('pickContrast', () => {
  const arts = cleanArticles(ronArad.articles);
  it('picks one per side and returns them in spatial order (left, center, right)', () => {
    expect(pickContrast(arts, ronArad.title).map((h) => h.outlet.name)).toEqual([
      'הארץ',
      'ynet',
      'ישראל היום',
    ]);
  });
  it('prefers left and right over center when capped', () => {
    expect(pickContrast(arts, ronArad.title, 2).map((h) => h.outlet.lean)).toEqual(['left', 'right']);
  });
  it('never uses a weak match as a side’s headline', () => {
    const weak = cleanArticles(
      ronArad.articles.map((a) => (a.id === 'a4' ? { ...a, storySimilarity: 0.4 } : a)),
    );
    expect(pickContrast(weak, ronArad.title).map((h) => h.outlet.name)).not.toContain('הארץ');
  });
  it('skips a headline equal to the story title', () => {
    expect(pickContrast(arts, 'דיווחים: צה״ל פעל בעומק לבנון').map((h) => h.articleId)).not.toContain('a1');
  });
});

describe('parseSummary', () => {
  const ctx = summaryContext(cleanArticles(ronArad.articles));
  const v2 = {
    version: 1,
    title: 'כותרת ניטרלית',
    bullets: [
      { text: 'כוח צה״ל פעל בלבנון.', article_ids: ['a1', 'a3', 'a5'] },
      { text: 'החיפוש לא העלה ממצאים.', article_ids: ['a4', 'missing'] },
    ],
    framing: [{ side: 'RIGHT', source_ids: ['hayom'], angle: 'מציג את האירוע כדיווח שלא אושר.' }],
    model: 'gemini-3.5-flash-lite',
  };
  it('resolves the pipeline’s article and source ids to outlet names', () => {
    const s = parseSummary(v2, ctx, '2026-03-07T06:00:00Z');
    expect(s?.bullets).toEqual([
      { text: 'כוח צה״ל פעל בלבנון.', sources: ['ישראל היום', 'ynet'] },
      { text: 'החיפוש לא העלה ממצאים.', sources: ['הארץ'] },
    ]);
    expect(s?.framing).toEqual([
      { side: 'right', outlets: ['ישראל היום'], text: 'מציג את האירוע כדיווח שלא אושר.' },
    ]);
    expect(s?.model).toBe('gemini-3.5-flash-lite');
    expect(s?.generatedAt).toBe('2026-03-07T06:00:00.000Z');
  });
  it('accepts a JSON string and the model lane’s {summary: string[]} draft shape', () => {
    expect(parseSummary(JSON.stringify(v2), ctx)?.bullets).toHaveLength(2);
    expect(
      parseSummary({ summary: ['א', 'ב'], framing: [{ outlets: ['ynet'], angle: 'ג' }] })?.framing[0],
    ).toEqual({
      side: null,
      outlets: ['ynet'],
      text: 'ג',
    });
  });
  it('returns null when there is nothing to show', () => {
    expect(parseSummary(null)).toBeNull();
    expect(parseSummary({ bullets: [], framing: [] })).toBeNull();
    expect(parseSummary('{broken')).toBeNull();
    expect(parseSummary('plain text')).toBeNull();
  });
  it('feeds the first bullet to list rows as the lede', () => {
    expect(toStoryListItem({ ...ronArad, summary: v2 }).lede).toBe('כוח צה״ל פעל בלבנון.');
  });
});

describe('toStoryDetail', () => {
  it('keeps time order and flags weak matches as off-topic', () => {
    const d = toStoryDetail(ronArad);
    expect(d.articles.map((a) => a.articleId)).toEqual(['a1', 'a3', 'a4', 'a5', 'a6']);
    expect(d.articles.find((a) => a.articleId === 'a5')?.offTopic).toBe(true);
    expect(d.articles.find((a) => a.articleId === 'a1')?.offTopic).toBe(false);
    expect(d.summary).toBeNull();
  });
});

describe('arrangeFeed', () => {
  const base = toStoryListItem(ronArad);
  const mk = (id: string, updatedAt: string, total: number, blindspot: 'left' | 'right' | null = null) => ({
    ...base,
    id,
    updatedAt,
    blindspot,
    coverage: { left: 0, center: total, right: 0, unrated: 0, total },
  });
  it('leads with the widest story of the last day and keeps it out of the list', () => {
    const feed = arrangeFeed([
      mk('new-small', '2026-03-07T09:00:00Z', 2),
      mk('new-big', '2026-03-07T08:00:00Z', 9),
      mk('old-huge', '2026-03-05T08:00:00Z', 30, 'right'),
    ]);
    expect(feed.lead?.id).toBe('new-big');
    expect(feed.stories.map((s) => s.id)).toEqual(['new-small', 'old-huge']);
    expect(feed.blindspot?.id).toBe('old-huge');
  });
  it('caps the list', () => {
    const many = Array.from({ length: 50 }, (_, i) => mk(`s${i}`, `2026-03-07T0${i % 9}:00:00Z`, 2));
    expect(arrangeFeed(many, 10).stories).toHaveLength(10);
  });
  it('handles an empty feed', () => {
    expect(arrangeFeed([])).toEqual({ lead: null, stories: [], blindspot: null });
  });
});
