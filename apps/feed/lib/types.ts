/**
 * View-model DTOs: the only shapes pages and components see.
 * Built by lib/view.ts from the rows lib/queries.ts selects. Never carries embeddings.
 * Dates are ISO strings so the same objects work in Server and Client Components.
 */

/** Where an outlet's audience sits. `null` = not placed on the line (sectoral or unrated). */
export type Lean = 'left' | 'center' | 'right';

export type Side = 'left' | 'right';

export type TopicSlug =
  | 'security'
  | 'politics'
  | 'economy'
  | 'tech'
  | 'sports'
  | 'health'
  | 'society'
  | 'world'
  | 'crime'
  | 'general';

export interface Outlet {
  id: string;
  name: string;
  slug: string;
  lean: Lean | null;
  owner: string | null;
  /** e.g. 'haredi', 'arab', 'business'; a sector is not a point on the left-right line. */
  sector: string | null;
  /** In the curated registry, so it has an outlet page. */
  curated: boolean;
}

export interface Coverage {
  left: number;
  center: number;
  right: number;
  /** Outlets with no lean (sectoral or not yet rated). */
  unrated: number;
  /** Distinct outlets. */
  total: number;
}

export interface Headline {
  articleId: string;
  outlet: Outlet;
  title: string;
  url: string;
  publishedAt: string | null;
}

export interface StoryListItem {
  id: string;
  title: string;
  topic: TopicSlug | null;
  /** Earliest article time in the story. */
  firstAt: string | null;
  /** Latest activity (newest article). */
  updatedAt: string;
  firstOutlet: Outlet | null;
  articleCount: number;
  coverage: Coverage;
  /** Distinct outlets, earliest first. */
  outlets: Outlet[];
  /** One headline per lean when possible, to show contrast in lists. */
  contrast: Headline[];
  /** Short neutral text: the first summary bullet, else null. */
  lede: string | null;
  /** The side that alone covered it, when the story is a blindspot. */
  blindspot: Side | null;
  imageUrl: string | null;
}

export interface SummaryBullet {
  text: string;
  /** Outlet names cited for this sentence. */
  sources: string[];
}

export interface FramingNote {
  /** Which column the angle belongs to, when the model said. */
  side: Lean | null;
  /** Outlets whose headlines share this angle. */
  outlets: string[];
  text: string;
}

export interface StorySummary {
  bullets: SummaryBullet[];
  framing: FramingNote[];
  /** Model id that wrote it. */
  model: string | null;
  generatedAt: string | null;
}

export interface TimelineArticle extends Headline {
  /** The clusterer flagged it as a weak match ("פחות קשור"). */
  offTopic: boolean;
}

export interface StoryDetail extends StoryListItem {
  summary: StorySummary | null;
  /** Oldest first. */
  articles: TimelineArticle[];
}

export interface Flash {
  id: string;
  title: string;
  url: string;
  publishedAt: string | null;
  outlet: Outlet;
}

export interface SourceRow {
  outlet: Outlet;
  articleCount: number;
  storyCount: number;
  lastSeenAt: string | null;
}

export interface PipelineRunView {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  status: string;
  durationSec: number | null;
  counts: Record<string, number>;
  error: string | null;
}

export interface SiteStats {
  storyCount: number;
  sourceCount: number;
  /** Newest article time anywhere. */
  latestAt: string | null;
}

export interface PipelineStatus {
  runs: PipelineRunView[];
  /** The latest OK or PARTIAL run, even when it is older than the runs listed. */
  lastOk: PipelineRunView | null;
  stats: SiteStats;
  articlesLast24h: number;
  /** Enabled feeds and the ones whose last fetch failed. */
  feeds: { total: number; failing: FailingFeed[] };
}

export interface FailingFeed {
  outlet: string;
  url: string;
  error: string | null;
  failures: number;
  lastOkAt: string | null;
}

export interface ArchiveDay {
  /** Israel calendar day, "YYYY-MM-DD". */
  day: string;
  storyCount: number;
  blindspotCount: number;
  /** The day's widest story. */
  top: { id: string; title: string; sourceCount: number };
}

export interface OutletStory {
  story: StoryListItem;
  /** This outlet's own headline in the story (its first article). */
  headline: Headline | null;
  /** It reported before every other outlet. */
  first: boolean;
}

export interface OutletProfile {
  outlet: Outlet;
  /** Homepage, for the outbound link. */
  homepage: string | null;
  domain: string | null;
  articleCount: number;
  /** Multi-source stories it took part in. */
  storyCount: number;
  /** Stories it reported first. */
  firstCount: number;
  /** Its stories that are blindspots (covered almost only by one side). */
  blindspotCount: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  /** Share of its stories per topic, largest first. */
  topics: { topic: TopicSlug; count: number }[];
  recent: OutletStory[];
}
