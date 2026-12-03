// Shape of Story.summary (JSONB). The pipeline writes it; the web reads it. Bump `version` on change.

export type Side = 'LEFT' | 'CENTER' | 'RIGHT';

export interface SummaryBullet {
  /** One neutral fact, Hebrew. */
  text: string;
  /** Article ids that support it (shown as source chips). */
  article_ids: string[];
}

export interface SummaryFraming {
  side: Side;
  /** Source ids whose headlines share this angle. */
  source_ids: string[];
  /** How this side frames the story, one sentence. */
  angle: string;
}

export interface StorySummaryV1 {
  version: 1;
  /** Neutral headline. */
  title: string;
  /** 2–4 facts. */
  bullets: SummaryBullet[];
  framing: SummaryFraming[];
  /** Model id that wrote it, e.g. "gemini-3.5-flash-lite". */
  model: string;
}

export function isStorySummaryV1(v: unknown): v is StorySummaryV1 {
  if (typeof v !== 'object' || v === null) return false;
  const s = v as Partial<StorySummaryV1>;
  return (
    s.version === 1 &&
    typeof s.title === 'string' &&
    Array.isArray(s.bullets) &&
    s.bullets.every((b) => typeof b?.text === 'string' && Array.isArray(b.article_ids)) &&
    Array.isArray(s.framing) &&
    s.framing.every(
      (f) =>
        (f?.side === 'LEFT' || f?.side === 'CENTER' || f?.side === 'RIGHT') &&
        Array.isArray(f.source_ids) &&
        typeof f.angle === 'string',
    ) &&
    typeof s.model === 'string'
  );
}
