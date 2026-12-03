/**
 * Shared TypeScript interfaces for the scraper app.
 */

export interface MatchResult {
  storyId: string;
  score: number;
  isNewStory: boolean;
}

export interface ExtractedArticle {
  title: string;
  contentPlain: string;
  /** Best-effort lead image for the article (e.g. og:image). */
  topImageUrl?: string;
  /** Final URL after redirects (e.g. from Google News redirect). */
  finalUrl?: string;
}

/** One article in the JSON output for embeddings/clustering pipeline. */
export interface ArticleOutput {
  title: string;
  link: string;
  pubDate: string;
  lede: string;
  source: string;
  /** Optional best-effort image (e.g. RSS enclosure / media:content). */
  imageUrl?: string;
}

/**
 * Anti-cheating: payload for the Labeling phase (Gold Set). The model must receive ONLY
 * title_a and title_b — no timestamps, URLs, or other fields — to prevent cheating.
 */
export interface LabelingPair {
  title_a: string;
  title_b: string;
}
