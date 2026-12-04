/**
 * Share cards (1200x630) drawn with next/og. Ink & Paper: paper background, serif headline, the coverage bar.
 * No outlet images, ever: only text and the bar. Hebrew goes through ./visual (the renderer has no bidi).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { LEAN_LABEL, leanSegments } from '../lean';
import type { Coverage, Side } from '../types';
import { clip, visualWords } from './visual';

export const OG_SIZE = { width: 1200, height: 630 };

const C = {
  paper: '#faf9f6',
  paper2: '#f2f0eb',
  ink: '#111111',
  ink2: '#3a3a3a',
  muted: '#6e6b66',
  hair: '#e4e1da',
  accent: '#c4321c',
  left: '#2c7a7b',
  center: '#a8a49c',
  right: '#c28a2c',
};
const LEAN_COLOR = { left: C.left, center: C.center, right: C.right } as const;

let fonts: Promise<{ name: string; data: Buffer; weight: 500 | 700 }[]> | null = null;
function loadFonts() {
  fonts ??= Promise.all([
    readFile(join(process.cwd(), 'lib/og-fonts/frl700.ttf')).then((data) => ({
      name: 'Serif',
      data,
      weight: 700 as const,
    })),
    readFile(join(process.cwd(), 'lib/og-fonts/heebo500.ttf')).then((data) => ({
      name: 'Sans',
      data,
      weight: 500 as const,
    })),
    readFile(join(process.cwd(), 'lib/og-fonts/heebo700.ttf')).then((data) => ({
      name: 'Sans',
      data,
      weight: 700 as const,
    })),
  ]);
  return fonts;
}

/** Right-aligned, wrapping Hebrew: words in a row-reverse box, each already in visual order. */
function He({ text, style }: { text: string; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'row-reverse',
        flexWrap: 'wrap',
        justifyContent: 'flex-start',
        ...style,
      }}
    >
      {visualWords(text).map((w, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: words repeat; order is the identity here
        <span key={i} style={{ marginLeft: '0.26em' }}>
          {w}
        </span>
      ))}
    </div>
  );
}

function Brand() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <He text="זוויות חדשות" style={{ fontFamily: 'Serif', fontSize: 34, color: C.ink }} />
      <svg
        width="38"
        height="38"
        viewBox="0 0 34 34"
        fill="none"
        stroke={C.ink}
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M5 29 L29 29" strokeWidth="2.6" />
        <path d="M5 29 L24 6" strokeWidth="2.6" />
        <path d="M13 29 A 9 9 0 0 0 10.6 22.6" strokeWidth="2" />
      </svg>
    </div>
  );
}

function Bar({ coverage }: { coverage: Coverage }) {
  const segs = leanSegments(coverage);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', width: '100%', height: 22, gap: 4 }}>
        {segs.length === 0 ? (
          <div style={{ display: 'flex', flex: 1, background: C.hair, borderRadius: 11 }} />
        ) : (
          segs.map((s) => (
            <div
              key={s.lean}
              style={{
                display: 'flex',
                width: `${s.pct}%`,
                background: LEAN_COLOR[s.lean],
                borderRadius: 11,
              }}
            />
          ))
        )}
      </div>
      <div style={{ display: 'flex', gap: 34, fontFamily: 'Sans', fontSize: 26, color: C.ink2 }}>
        {(['left', 'center', 'right'] as const).map((l) => (
          <div
            key={l}
            style={{ display: 'flex', flexDirection: 'row-reverse', alignItems: 'center', gap: 10 }}
          >
            <div
              style={{ display: 'flex', width: 16, height: 16, borderRadius: 4, background: LEAN_COLOR[l] }}
            />
            <span style={{ fontWeight: 700, color: C.ink }}>{coverage[l]}</span>
            <He text={LEAN_LABEL[l]} />
          </div>
        ))}
      </div>
    </div>
  );
}

export interface CardInput {
  kicker: string;
  /** Red kicker (blindspot). */
  alarm?: boolean;
  title: string;
  coverage?: Coverage;
  /** One line under the bar, e.g. who covered it. */
  note?: string;
  footer?: string;
}

export async function renderCard(input: CardInput): Promise<ImageResponse> {
  const title = clip(input.title, 120);
  const size = title.length > 80 ? 54 : title.length > 50 ? 62 : 70;
  return new ImageResponse(
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        height: '100%',
        background: C.paper,
        padding: '52px 64px 44px',
        fontFamily: 'Sans',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          paddingBottom: 22,
          borderBottom: `3px solid ${C.ink}`,
        }}
      >
        <He text={input.footer ?? 'zaviot.vercel.app'} style={{ fontSize: 24, color: C.muted }} />
        <Brand />
      </div>
      <He
        text={input.kicker}
        style={{
          marginTop: 34,
          fontSize: 28,
          fontWeight: 700,
          color: input.alarm ? C.accent : C.ink2,
        }}
      />
      <He
        text={title}
        style={{ marginTop: 14, fontFamily: 'Serif', fontSize: size, lineHeight: 1.18, color: C.ink }}
      />
      <div style={{ display: 'flex', flex: 1 }} />
      {input.coverage ? <Bar coverage={input.coverage} /> : null}
      {input.note ? (
        <He text={clip(input.note, 95)} style={{ marginTop: 16, fontSize: 25, color: C.muted }} />
      ) : null}
    </div>,
    { ...OG_SIZE, fonts: await loadFonts() },
  );
}

export function blindspotKicker(side: Side | null): string {
  if (side === 'left') return 'נקודה עיוורת: סוקר כמעט רק בשמאל';
  if (side === 'right') return 'נקודה עיוורת: סוקר כמעט רק בימין';
  return 'נקודה עיוורת';
}
