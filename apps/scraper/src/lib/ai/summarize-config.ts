/** Summarization config for Groq-based summarization. Kill switch: SUMMARY_ENABLED=false or SUMMARY=off. */
export const GROQ_API_KEY = process.env.GROQ_API_KEY ?? '';

export const GROQ_MODEL =
  process.env.GROQ_MODEL ?? 'llama-3-8b-8192';

export const SUMMARY_MAX_BODY_CHARS = parseInt(
  process.env.SUMMARY_MAX_BODY_CHARS ?? '2000',
  10,
);

function isSummaryDisabled(): boolean {
  const summaryEnv = (process.env.SUMMARY ?? '').toLowerCase();
  if (['off', '0', 'false', 'no'].includes(summaryEnv)) return true;
  const enabled = process.env.SUMMARY_ENABLED;
  return enabled === 'false' || enabled === '0';
}

export const SUMMARY_ENABLED = !isSummaryDisabled();

/** Timeout for a single summarize request to Groq. */
export const SUMMARY_REQUEST_TIMEOUT_MS = parseInt(
  process.env.SUMMARY_REQUEST_TIMEOUT_MS ?? '180000',
  10,
);
