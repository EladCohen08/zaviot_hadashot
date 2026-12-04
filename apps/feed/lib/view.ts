/**
 * Pure mappers from selected DB rows to view DTOs. No Prisma, no I/O: unit-tested in lib/view.test.ts.
 * Input types mirror the explicit selects in lib/queries.ts (schema v2, camelCase Prisma fields).
 */
import { blindspotSide, coverageOf } from './lean';
import { isJunkSource, parseLean, type RawSource, toOutlet } from './outlets';
import { dominantTopic, toTopicSlug } from './topics';
import type {
  FramingNote,
  Headline,
  Outlet,
  Side,
  StoryDetail,
  StoryListItem,
  StorySummary,
  SummaryBullet,
  TimelineArticle,
} from './types';

type DateLike = Date | string | null | undefined;

export interface RawArticle {
  id: string;
  title: string;
  url: string;
  publishedAt: DateLike;
  topic?: string | null;
  storySimilarity?: number | null;
  imageUrl?: string | null;
  source: RawSource;
}

export interface RawStory {
  id: string;
  title: string;
  summary?: unknown;
  summaryUpdatedAt?: DateLike;
  topic?: string | null;
  /** v2 enum: FOR_LEFT = the left under-covers it (covered by the right). Undefined = compute from coverage. */
  blindspot?: string | null;
  lastActivityAt: DateLike;
  articles: RawArticle[];
}

/** Articles that match the story below this similarity are shown faded as "פחות קשור". */
export const OFF_TOPIC_BELOW = 0.68;

export function iso(d: DateLike): string | null {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? null : x.toISOString();
}

function time(d: DateLike): number {
  const s = iso(d);
  return s ? Date.parse(s) : Number.POSITIVE_INFINITY;
}

/** Drops non-publishers and sorts oldest first (undated last). */
export function cleanArticles<A extends RawArticle>(articles: A[]): A[] {
  return articles
    .filter((a) => !isJunkSource(a.source.name))
    .slice()
    .sort((a, b) => time(a.publishedAt) - time(b.publishedAt));
}

export function toHeadline(a: RawArticle, outlet: Outlet): Headline {
  return {
    articleId: a.id,
    outlet,
    title: a.title.trim(),
    url: a.url,
    publishedAt: iso(a.publishedAt),
  };
}

/** Distinct outlets in first-appearance order, keyed by source id. */
export function outletsOf(articles: RawArticle[]): Outlet[] {
  const seen = new Map<string, Outlet>();
  for (const a of articles) if (!seen.has(a.source.id)) seen.set(a.source.id, toOutlet(a.source));
  return [...seen.values()];
}

function normTitle(s: string): string {
  return s.replace(/[\s"'״׳“”‘’.,:;!?\-–—|]+/g, '');
}

function isWeakMatch(a: RawArticle): boolean {
  return typeof a.storySimilarity === 'number' && a.storySimilarity < OFF_TOPIC_BELOW;
}

const SPATIAL = { left: 0, center: 1, right: 2 } as const;

/** Left, center, right, then unrated: the order the spectrum reads in physically (left first). */
export function spatialOrder(headlines: Headline[]): Headline[] {
  return [...headlines].sort(
    (a, b) => (a.outlet.lean ? SPATIAL[a.outlet.lean] : 3) - (b.outlet.lean ? SPATIAL[b.outlet.lean] : 3),
  );
}

/**
 * Up to `max` headlines that show the spread: the first left, right and center outlet,
 * then other outlets. Skips headlines identical to the story title.
 */
export function pickContrast(articles: RawArticle[], storyTitle: string, max = 3): Headline[] {
  const title = normTitle(storyTitle);
  const firstPerOutlet = new Map<string, { a: RawArticle; o: Outlet }>();
  for (const a of articles) {
    if (firstPerOutlet.has(a.source.id)) continue;
    if (normTitle(a.title) === title) continue;
    if (isWeakMatch(a)) continue;
    firstPerOutlet.set(a.source.id, { a, o: toOutlet(a.source) });
  }
  const pool = [...firstPerOutlet.values()];
  const out: Headline[] = [];
  const used = new Set<string>();
  for (const lean of ['left', 'right', 'center'] as const) {
    const hit = pool.find((p) => p.o.lean === lean && !used.has(p.a.id));
    if (hit && out.length < max) {
      out.push(toHeadline(hit.a, hit.o));
      used.add(hit.a.id);
    }
  }
  for (const p of pool) {
    if (out.length >= max) break;
    if (used.has(p.a.id)) continue;
    out.push(toHeadline(p.a, p.o));
    used.add(p.a.id);
  }
  return spatialOrder(out);
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function strList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter((s): s is string => !!s);
  const s = str(v);
  return s ? [s] : [];
}

function parseJsonish(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return v;
  try {
    return JSON.parse(t);
  } catch {
    return v;
  }
}

function uniq(xs: string[]): string[] {
  return [...new Set(xs)];
}

/** Lets the summary's article/source ids resolve to outlet names. */
export interface SummaryContext {
  outletByArticle: Map<string, Outlet>;
  outletBySource: Map<string, Outlet>;
}

export function summaryContext(articles: RawArticle[]): SummaryContext {
  const outletByArticle = new Map<string, Outlet>();
  const outletBySource = new Map<string, Outlet>();
  for (const a of articles) {
    const o = outletBySource.get(a.source.id) ?? toOutlet(a.source);
    outletBySource.set(a.source.id, o);
    outletByArticle.set(a.id, o);
  }
  return { outletByArticle, outletBySource };
}

function toBullet(v: unknown, ctx?: SummaryContext): SummaryBullet | null {
  if (typeof v === 'string') return str(v) ? { text: v.trim(), sources: [] } : null;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const text = str(o.text);
    if (!text) return null;
    const fromIds = strList(o.article_ids)
      .map((id) => ctx?.outletByArticle.get(id)?.name)
      .filter((n): n is string => !!n);
    return { text, sources: uniq([...fromIds, ...strList(o.sources)]) };
  }
  return null;
}

function toFraming(v: unknown, ctx?: SummaryContext): FramingNote | null {
  if (typeof v === 'string') return str(v) ? { side: null, outlets: [], text: v.trim() } : null;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const text = str(o.angle) ?? str(o.text);
    if (!text) return null;
    const fromIds = strList(o.source_ids)
      .map((id) => ctx?.outletBySource.get(id)?.name)
      .filter((n): n is string => !!n);
    return { side: parseLean(str(o.side)), outlets: uniq([...fromIds, ...strList(o.outlets)]), text };
  }
  return null;
}

/**
 * Reads Story.summary: the v2 JSON written by the pipeline
 * {version, title, bullets: [{text, article_ids}], framing: [{side, source_ids, angle}], model}
 * (also tolerates a JSON string of it, `summary: string[]`, and outlet names instead of ids).
 * Returns null when there is nothing to show, so pages render their "not yet summarised" state.
 */
export function parseSummary(
  summary: unknown,
  ctx?: SummaryContext,
  generatedAt?: DateLike,
): StorySummary | null {
  const v = parseJsonish(summary);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const list = o.bullets ?? o.summary;
  const bullets = (Array.isArray(list) ? list : [])
    .map((b) => toBullet(b, ctx))
    .filter((b): b is SummaryBullet => !!b);
  const framing = (Array.isArray(o.framing) ? o.framing : [])
    .map((f) => toFraming(f, ctx))
    .filter((f): f is FramingNote => !!f);
  if (bullets.length === 0 && framing.length === 0) return null;
  return { bullets, framing, model: str(o.model), generatedAt: iso(generatedAt) };
}

/** v2 Blindspot enum -> the side that covered it. FOR_LEFT: the left under-covers, so it ran on the right. */
function parseBlindspot(v: string | null | undefined): Side | null | undefined {
  if (v === undefined) return undefined;
  if (v === 'FOR_LEFT') return 'right';
  if (v === 'FOR_RIGHT') return 'left';
  return null;
}

export function toStoryListItem(raw: RawStory): StoryListItem {
  const articles = cleanArticles(raw.articles);
  const outlets = outletsOf(articles);
  const coverage = coverageOf(outlets);
  const stored = parseBlindspot(raw.blindspot);
  const summary = parseSummary(raw.summary, summaryContext(articles));
  const first = articles.find((a) => a.publishedAt) ?? articles[0];
  const latest = articles.reduce<number>((m, a) => {
    const t = time(a.publishedAt);
    return Number.isFinite(t) && t > m ? t : m;
  }, Number.NEGATIVE_INFINITY);
  return {
    id: raw.id,
    title: raw.title.trim(),
    topic: toTopicSlug(raw.topic) ?? dominantTopic(articles.map((a) => a.topic)),
    firstAt: iso(first?.publishedAt),
    updatedAt: Number.isFinite(latest)
      ? new Date(latest).toISOString()
      : (iso(raw.lastActivityAt) ?? new Date(0).toISOString()),
    firstOutlet: first ? toOutlet(first.source) : null,
    articleCount: articles.length,
    coverage,
    outlets,
    contrast: pickContrast(articles, raw.title),
    lede: summary?.bullets[0]?.text ?? null,
    blindspot: stored === undefined ? blindspotSide(coverage) : stored,
    imageUrl: articles.find((a) => a.imageUrl)?.imageUrl ?? null,
  };
}

export function toStoryDetail(raw: RawStory): StoryDetail {
  const base = toStoryListItem(raw);
  const articles = cleanArticles(raw.articles);
  const timeline: TimelineArticle[] = articles.map((a) => ({
    ...toHeadline(a, toOutlet(a.source)),
    offTopic: isWeakMatch(a),
  }));
  return {
    ...base,
    summary: parseSummary(raw.summary, summaryContext(articles), raw.summaryUpdatedAt),
    articles: timeline,
  };
}

/** Stories worth listing: at least two distinct real publishers. */
export function isMultiSource(s: Pick<StoryListItem, 'coverage'>): boolean {
  return s.coverage.total >= 2;
}
