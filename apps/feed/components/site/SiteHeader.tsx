import Link from 'next/link';
import { formatFullDate, formatTime } from '@/lib/format';
import type { SiteStats } from '@/lib/types';
import { LogoMark } from '../ui/Logo';
import { BottomNav, NavLinks } from './NavLinks';
import { ThemeToggle } from './ThemeToggle';

const SearchIcon = (
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    aria-hidden="true"
  >
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

export function SiteHeader({ stats }: { stats: SiteStats | null }) {
  return (
    <>
      <a className="skip" href="#main">
        דלג לתוכן
      </a>
      <div className="topbar">
        <div className="wrap in">
          <span className="num">
            {stats?.latestAt
              ? `${formatFullDate(stats.latestAt)} · עודכן ${formatTime(stats.latestAt)}`
              : 'זוויות חדשות'}
          </span>
          <span>
            {stats ? (
              <span className="num">
                {stats.storyCount.toLocaleString('he-IL')} סיפורים · {stats.sourceCount} מקורות
              </span>
            ) : null}
            <Link href="/methodology" className="u">
              איך זה עובד
            </Link>
          </span>
        </div>
      </div>
      <header className="site-head">
        <div className="wrap mast">
          <Link href="/" className="logo" aria-label="זוויות חדשות, לעמוד הראשי">
            <LogoMark />
            <span className="word">זוויות חדשות</span>
            <span className="tag">אותו סיפור, מכל הזוויות</span>
          </Link>
          <div className="mast-tools">
            <form className="search" action="/search" role="search">
              {SearchIcon}
              <label htmlFor="q" className="sr-only">
                חיפוש
              </label>
              <input
                id="q"
                name="q"
                type="search"
                placeholder="חיפוש סיפור, מקור או נושא"
                autoComplete="off"
              />
            </form>
            <Link href="/search" className="icon-btn only-m" aria-label="חיפוש">
              {SearchIcon}
            </Link>
            <ThemeToggle />
          </div>
        </div>
        <nav className="nav" aria-label="מדורים">
          <div className="wrap in">
            <NavLinks />
          </div>
        </nav>
      </header>
      <BottomNav />
    </>
  );
}

export function SiteFooter() {
  return (
    <footer className="foot">
      <div className="wrap in">
        <span>זוויות חדשות · אותו סיפור, מכל הזוויות</span>
        <nav aria-label="על האתר">
          <Link href="/methodology">איך זה עובד</Link>
          <Link href="/sources">מקורות ובעלות</Link>
          <Link href="/status">סטטוס</Link>
        </nav>
      </div>
    </footer>
  );
}
