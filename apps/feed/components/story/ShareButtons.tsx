'use client';

import { useState } from 'react';

export function ShareButtons({ title }: { title: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        /* dismissed: fall back to copy */
      }
    }
    await copy();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  }
  return (
    <div className="share">
      <button type="button" className="btn" onClick={share}>
        שיתוף
      </button>
      <button type="button" className="btn ghost" onClick={copy} aria-live="polite">
        {copied ? 'הקישור הועתק' : 'העתקת קישור'}
      </button>
    </div>
  );
}
