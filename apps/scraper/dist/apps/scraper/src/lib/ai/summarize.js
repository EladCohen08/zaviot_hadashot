"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runSummarizeOnly = runSummarizeOnly;
/**
 * Hebrew news summarization via Groq.
 * Runs after cluster step; picks up stories with no summary, generates a short bullet summary per story.
 */
require("dotenv/config");
const groq_sdk_1 = __importDefault(require("groq-sdk"));
const src_1 = require("../../../../../packages/db/src");
const logger_1 = require("../logger");
const summarize_config_1 = require("./summarize-config");
const groq = new groq_sdk_1.default({ apiKey: summarize_config_1.GROQ_API_KEY });
const PROMPT_TEMPLATE = `אתה עורך חדשות אובייקטיבי. תפקידך לסכם אירועים בצורה עובדתית, מדויקת ותמציתית.

להלן טקסטים ממספר כתבות על אותו אירוע:
{articles}

כתוב סיכום קצר מאוד של 2 עד 4 נקודות בעברית.

חוקים נוקשים:
1. עובדות בלבד. ללא דעות, פרשנות או מילות תואר מוגזמות.
2. כל נקודה חייבת להיות משפט אחד ברור, שלם וסגור.
3. אל תזכיר שמות של כתבים, מקורות או אתרי חדשות.
4. אל תשתמש בעיצוב טקסט מכל סוג (ללא כוכביות, ללא הדגשות).
5. אל תחזור על טקסט הכתבות ואל תצטט פסקאות שלמות; סכם במילים שלך.
6. היה תמציתי ככל האפשר והשתמש במספר המילים המינימלי הדרוש.

פורמט מחייב - החזר אך ורק את הנקודות, כל נקודה בשורה חדשה נפרדת. התחל כל שורה בתו "•" ולאחריו רווח.
דוגמה לפורמט הנדרש:
• משפט ראשון עם עובדה מרכזית.
• משפט שני עם הקשר נוסף.
• משפט שלישי אם צריך.`;
const TITLE_DISPLAY_LEN = 40;
function buildArticlesBlock(articles) {
    return articles
        .map((a) => {
        const raw = (a.description ?? '').trim().slice(0, summarize_config_1.SUMMARY_MAX_BODY_CHARS);
        const body = raw === '' ? '[אין תוכן מורחב, הסתמך על הכותרת]' : raw;
        return `כותרת: ${a.title}\nתוכן: ${body}`;
    })
        .join('\n\n');
}
function buildPrompt(articles) {
    const articlesBlock = buildArticlesBlock(articles);
    return PROMPT_TEMPLATE.replace('{articles}', articlesBlock);
}
/** Parse "try again in 4m46.848s" or "in 30s" from Groq 429 message; return wait ms (capped at 5 min). */
function parseRetryAfterMs(err) {
    const msg = typeof err?.message === 'string'
        ? err.message
        : '';
    const nested = err?.error?.message;
    const full = [msg, typeof nested === 'string' ? nested : ''].join(' ');
    const m = full.match(/try again in (\d+)(?:m|min)(\d*(?:\.\d+)?)?s?|try again in (\d+(?:\.\d+)?)s/i);
    if (!m)
        return null;
    const min = m[1] ? parseInt(m[1], 10) : 0;
    const sec = (m[2] ? parseFloat(m[2]) : 0) + (m[3] ? parseFloat(m[3]) : 0);
    const totalSec = min * 60 + sec;
    const capped = Math.min(Math.ceil(totalSec * 1000), 5 * 60 * 1000);
    return capped > 0 ? capped : null;
}
async function callGroq(prompt) {
    if (!summarize_config_1.GROQ_API_KEY) {
        throw new Error('GROQ_API_KEY is not set');
    }
    const timeoutMs = summarize_config_1.SUMMARY_REQUEST_TIMEOUT_MS;
    const maxAttempts = 5;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let attempt = 0;
    let delayMs = 2000;
    // Simple exponential backoff on 429 responses from Groq.
    // Other errors still bubble up to the caller.
    // eslint-disable-next-line no-constant-condition
    while (true) {
        attempt += 1;
        try {
            const completionPromise = groq.chat.completions.create({
                model: summarize_config_1.GROQ_MODEL,
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.3,
                max_tokens: 300,
            });
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error('Groq summarization timed out')), timeoutMs);
            });
            const completion = (await Promise.race([
                completionPromise,
                timeoutPromise,
            ]));
            return completion.choices[0]?.message?.content?.trim() ?? '';
        }
        catch (err) {
            const anyErr = err;
            const status = anyErr.status ?? anyErr.statusCode;
            const is429 = status === 429 ||
                anyErr.code === 429 ||
                (typeof anyErr.message === 'string' &&
                    anyErr.message.includes('429'));
            if (is429 && attempt < maxAttempts) {
                const retryMs = parseRetryAfterMs(err);
                const waitMs = retryMs ?? delayMs;
                logger_1.logger.warn({ attempt, waitMs: Math.round(waitMs / 1000), retryFromApi: !!retryMs }, '[summarize] Groq 429 rate limit hit, backing off');
                await sleep(waitMs);
                if (!retryMs)
                    delayMs *= 2;
                continue;
            }
            throw err;
        }
    }
}
/**
 * Run summarization for all stories that have no summary yet.
 * On AI server errors: log warning, skip that story (summary stays null for retry next iteration).
 * Returns number of stories summarized.
 */
async function runSummarizeOnly() {
    if (!summarize_config_1.SUMMARY_ENABLED) {
        console.log('[summarize] Disabled (SUMMARY=off or SUMMARY_ENABLED=false)');
        return 0;
    }
    const start = Date.now();
    const stories = await src_1.prisma.story.findMany({
        where: { summary: null },
        select: {
            id: true,
            title: true,
            articles: {
                select: { title: true, description: true },
                orderBy: { published_at: 'desc' },
            },
        },
    });
    const toProcess = stories.filter((s) => s.articles.length > 0);
    if (toProcess.length === 0) {
        console.log('[summarize] 0 stories to summarize');
        return 0;
    }
    console.log(`[summarize] ${toProcess.length} stories to summarize`);
    let summarized = 0;
    for (let i = 0; i < toProcess.length; i++) {
        const story = toProcess[i];
        const storyStart = Date.now();
        const titleDisplay = story.title.length > TITLE_DISPLAY_LEN
            ? story.title.slice(0, TITLE_DISPLAY_LEN) + '...'
            : story.title;
        try {
            const prompt = buildPrompt(story.articles.map((a) => ({
                title: a.title,
                description: a.description,
            })));
            const summary = await callGroq(prompt);
            if (!summary) {
                logger_1.logger.warn({ storyId: story.id, title: story.title }, '[summarize] Empty response from Groq, skipping');
                continue;
            }
            await src_1.prisma.story.update({
                where: { id: story.id },
                data: { summary },
            });
            summarized += 1;
            const elapsed = (Date.now() - storyStart) / 1000;
            console.log(`[summarize] ${i + 1}/${toProcess.length} | "${titleDisplay}" | ${elapsed.toFixed(1)}s`);
        }
        catch (err) {
            logger_1.logger.warn({ err, storyId: story.id, title: story.title }, '[summarize] AI server error or unreachable, skipping story');
            // story stays with summary: null — will be retried next iteration
        }
    }
    const totalSec = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`[summarize] Done in ${totalSec}s | ${summarized} stories summarized`);
    return summarized;
}
