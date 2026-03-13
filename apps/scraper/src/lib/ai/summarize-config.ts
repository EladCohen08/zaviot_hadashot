/**
 * Summarization config. Scraper calls the AI server (which uses Ollama internally).
 * Kill switch: SUMMARY_ENABLED=false.
 */
export const AI_SERVER_URL =
  process.env.AI_SERVER_URL ?? 'http://localhost:8000';
export const SUMMARY_MAX_BODY_CHARS = parseInt(
  process.env.SUMMARY_MAX_BODY_CHARS ?? '300',
  10
);
export const SUMMARY_ENABLED =
  process.env.SUMMARY_ENABLED !== 'false' && process.env.SUMMARY_ENABLED !== '0';

/** Timeout for a single summarize request (server may call Ollama). */
export const SUMMARY_REQUEST_TIMEOUT_MS = parseInt(
  process.env.SUMMARY_REQUEST_TIMEOUT_MS ?? '120000',
  10
);
