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
}
