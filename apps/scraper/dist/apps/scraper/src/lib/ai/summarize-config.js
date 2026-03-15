"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SUMMARY_REQUEST_TIMEOUT_MS = exports.SUMMARY_ENABLED = exports.SUMMARY_MAX_BODY_CHARS = exports.GROQ_MODEL = exports.GROQ_API_KEY = void 0;
/** Summarization config for Groq-based summarization. Kill switch: SUMMARY_ENABLED=false or SUMMARY=off. */
exports.GROQ_API_KEY = process.env.GROQ_API_KEY ?? '';
exports.GROQ_MODEL = process.env.GROQ_MODEL ?? 'llama-3-8b-8192';
exports.SUMMARY_MAX_BODY_CHARS = parseInt(process.env.SUMMARY_MAX_BODY_CHARS ?? '2000', 10);
function isSummaryDisabled() {
    const summaryEnv = (process.env.SUMMARY ?? '').toLowerCase();
    if (['off', '0', 'false', 'no'].includes(summaryEnv))
        return true;
    const enabled = process.env.SUMMARY_ENABLED;
    return enabled === 'false' || enabled === '0';
}
exports.SUMMARY_ENABLED = !isSummaryDisabled();
/** Timeout for a single summarize request to Groq. */
exports.SUMMARY_REQUEST_TIMEOUT_MS = parseInt(process.env.SUMMARY_REQUEST_TIMEOUT_MS ?? '180000', 10);
