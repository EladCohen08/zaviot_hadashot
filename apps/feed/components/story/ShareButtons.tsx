'use client';

import { useEffect, useState } from 'react';

const WA = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3 1 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2.1.7 2.8.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2Z" />
  </svg>
);
const TG = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M21.9 4.3 18.7 19.5c-.2 1-.9 1.3-1.8.8l-4.9-3.6-2.4 2.3c-.3.3-.5.5-1 .5l.4-5L18 6.3c.4-.4-.1-.6-.6-.2L6.2 13.1l-4.8-1.5c-1-.3-1-1 .2-1.5L20.5 2.9c.9-.3 1.6.2 1.4 1.4Z" />
  </svg>
);

/**
 * Share row: WhatsApp and Telegram first (how Israelis share news), then the system sheet and copy.
 * `path` defaults to the current page; the link previews with the page's OG card.
 */
export function ShareButtons({ title, path }: { title: string; path?: string }) {
  const [copied, setCopied] = useState(false);
  const [url, setUrl] = useState(path ?? '');
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    setUrl(new URL(path ?? window.location.pathname, window.location.origin).toString());
    setCanShare(typeof navigator.share === 'function');
  }, [path]);

  async function share() {
    try {
      await navigator.share({ title, url });
    } catch {
      /* dismissed */
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  }
  const text = `${title}\n${url}`;
  return (
    <div className="share">
      <a
        className="btn"
        href={`https://wa.me/?text=${encodeURIComponent(text)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {WA}
        וואטסאפ
      </a>
      <a
        className="btn"
        href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        {TG}
        טלגרם
      </a>
      {canShare ? (
        <button type="button" className="btn ghost" onClick={share}>
          עוד…
        </button>
      ) : null}
      <button type="button" className="btn ghost" onClick={copy} aria-live="polite">
        {copied ? 'הקישור הועתק' : 'העתקת קישור'}
      </button>
    </div>
  );
}
