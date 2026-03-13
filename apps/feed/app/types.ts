export type Source = {
  id: string;
  name: string;
  homepage_url: string;
};

export type Article = {
  id: string;
  url: string;
  title: string;
  description: string | null;
  top_image_url: string | null;
  published_at: string | null;
  source_id: string;
  source: Source;
};

export type Story = {
  id: string;
  title: string;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
  /** Last activity on the story cluster (used for "last updated" in UI). */
  lastActivityAt?: string;
  articles: Article[];
};
