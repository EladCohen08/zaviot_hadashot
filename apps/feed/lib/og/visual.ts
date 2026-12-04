/**
 * Hebrew for the OG image renderer (satori), which lays every run out left to right and has no bidi.
 * We hand it words already in visual order: the words go in a row-reverse flex box (first word on the right),
 * and inside each word the characters are reversed, except Latin/number runs, which stay as they are.
 * Pure: unit-tested in lib/og/visual.test.ts.
 */

const LTR_RUN = /[A-Za-z0-9]+(?:[.,:/%'’-][A-Za-z0-9]+)*%?/g;
const HAS_LTR_ONLY = /^[A-Za-z0-9.,:/%'’!?&+() -]+$/;
const MIRROR: Record<string, string> = {
  '(': ')',
  ')': '(',
  '[': ']',
  ']': '[',
  '{': '}',
  '}': '{',
  '<': '>',
  '>': '<',
};

/** One word (no spaces) in visual left-to-right order. */
export function visualWord(word: string): string {
  if (HAS_LTR_ONLY.test(word)) {
    // Punctuation after a Latin word in a Hebrew line belongs to the line: it shows on the word's left.
    const m = word.match(/^(.*?)([.,:;!?]*)$/);
    return m ? `${m[2]}${m[1]}` : word;
  }
  const parts: string[] = [];
  let last = 0;
  for (const m of word.matchAll(LTR_RUN)) {
    const at = m.index ?? 0;
    for (const ch of word.slice(last, at)) parts.push(MIRROR[ch] ?? ch);
    parts.push(m[0]);
    last = at + m[0].length;
  }
  for (const ch of word.slice(last)) parts.push(MIRROR[ch] ?? ch);
  return parts.reverse().join('');
}

/**
 * Words in reading order, each already visual. Consecutive Latin-only words stay together as one token,
 * so "The Times of Israel" isn't flipped by the row-reverse layout.
 */
export function visualWords(text: string): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    if (prev !== undefined && HAS_LTR_ONLY.test(w) && HAS_LTR_ONLY.test(prev))
      out[out.length - 1] = `${prev} ${w}`;
    else out.push(w);
  }
  return out.map(visualWord);
}

/** Cuts long text at a word boundary for a card. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 12)).trim()}…`;
}
