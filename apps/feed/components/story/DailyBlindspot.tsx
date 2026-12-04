import Link from 'next/link';
import { blindspotBadge, blindspotGap } from '@/lib/lean';
import { SITE_URL } from '@/lib/site';
import type { StoryListItem } from '@/lib/types';
import { LeanBar, LeanLegend } from '../ui/LeanBar';
import { OutletMarks } from '../ui/Outlet';
import { ShareButtons } from './ShareButtons';

/** Today's top blindspot, big, with share buttons: the card people forward on WhatsApp. */
export function DailyBlindspot({ story }: { story: StoryListItem }) {
  if (!story.blindspot) return null;
  const names = story.outlets.map((o) => o.name);
  return (
    <section className="daily-blind" aria-labelledby="daily-h">
      <div className="kicker">
        <span className="badge-blind">◐ הנקודה העיוורת של היום</span>
        <span className="muted">{blindspotBadge(story.blindspot, story.coverage)}</span>
      </div>
      <h2 className="h-l" id="daily-h">
        <Link href={`/story/${story.id}`} className="hl-link">
          {story.title}
        </Link>
      </h2>
      <div className="daily-cov">
        <LeanBar coverage={story.coverage} size="big" />
        <LeanLegend coverage={story.coverage} />
      </div>
      <p className="daily-who">
        <OutletMarks outlets={story.outlets} max={6} />
        <span>
          סוקר ע״י {names.slice(0, 5).join(', ')}
          {names.length > 5 ? ` ועוד ${names.length - 5}` : ''}.{' '}
          {blindspotGap(story.coverage, story.blindspot)}
        </span>
      </p>
      <ShareButtons title={`הנקודה העיוורת של היום: ${story.title}`} url={`${SITE_URL}/blindspot`} />
    </section>
  );
}

const TELEGRAM_URL = process.env.NEXT_PUBLIC_TELEGRAM_URL;

/** "Get it every morning": a Telegram channel when one exists; until then, an honest placeholder. */
export function DailySignup() {
  return (
    <section className="signup" aria-labelledby="signup-h">
      <h2 className="h-s" id="signup-h">
        הנקודה העיוורת, כל בוקר
      </h2>
      {TELEGRAM_URL ? (
        <>
          <p>סיפור אחד ביום שצד אחד של המפה כמעט לא סיקר. בלי פרסומות, בלי ספאם.</p>
          <a className="btn" href={TELEGRAM_URL} target="_blank" rel="noopener noreferrer">
            הצטרפות לערוץ בטלגרם
          </a>
        </>
      ) : (
        <>
          <p>
            ערוץ טלגרם ומייל יומי בדרך: סיפור אחד ביום שצד אחד של המפה כמעט לא סיקר. בינתיים, הדף הזה מתעדכן
            כל רבע שעה, ואפשר להוסיף את האתר למסך הבית.
          </p>
          <span className="pill-soon">בקרוב</span>
        </>
      )}
    </section>
  );
}
