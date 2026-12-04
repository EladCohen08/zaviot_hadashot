'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { TOPICS } from '@/lib/topics';

const MAIN = [
  { href: '/', label: 'ראשי' },
  { href: '/blindspot', label: 'נקודות עיוורות' },
  ...TOPICS.map((t) => ({ href: `/topic/${t.slug}`, label: t.label })),
  { href: '/archive', label: 'ארכיון' },
  { href: '/sources', label: 'מקורות' },
];

function isOn(path: string, href: string): boolean {
  return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}

export function NavLinks() {
  const path = usePathname() ?? '/';
  return (
    <>
      {MAIN.map((l) => (
        <Link key={l.href} href={l.href} aria-current={isOn(path, l.href) ? 'page' : undefined}>
          {l.label}
        </Link>
      ))}
      <span className="spacer" />
      <Link href="/mivzakim" className="live" aria-current={isOn(path, '/mivzakim') ? 'page' : undefined}>
        <span className="dot" />
        מבזקים
      </Link>
    </>
  );
}

const TABS = [
  {
    href: '/',
    label: 'ראשי',
    icon: <path d="M4 5h16M4 12h16M4 19h10" />,
  },
  {
    href: '/blindspot',
    label: 'עיוורות',
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
      </>
    ),
  },
  {
    href: '/mivzakim',
    label: 'מבזקים',
    icon: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
      </>
    ),
  },
  {
    href: '/archive',
    label: 'ארכיון',
    icon: (
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="2" />
        <path d="M3.5 10h17M8 3v4M16 3v4" />
      </>
    ),
  },
];

export function BottomNav() {
  const path = usePathname() ?? '/';
  return (
    <nav className="bnav" aria-label="ניווט ראשי">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} aria-current={isOn(path, t.href) ? 'page' : undefined}>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            {t.icon}
          </svg>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
