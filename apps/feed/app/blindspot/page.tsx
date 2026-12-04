import Link from 'next/link';
import { DailyBlindspot, DailySignup } from '@/components/story/DailyBlindspot';
import { ListPage } from '@/components/story/ListPage';
import { BLINDSPOT_MIN_RATED, BLINDSPOT_SHARE } from '@/lib/lean';
import { getBlindspots } from '@/lib/queries';

export const revalidate = 300;
export const metadata = {
  title: 'נקודות עיוורות',
  description: 'סיפורים שסוקרו כמעט רק בצד אחד של המפה התקשורתית.',
};

export default async function BlindspotPage() {
  const stories = await getBlindspots();
  const [top, ...rest] = stories;
  return (
    <ListPage
      hero={
        top ? (
          <>
            <DailyBlindspot story={top} />
            {rest.length > 0 ? <h2 className="sec-title">עוד נקודות עיוורות</h2> : null}
          </>
        ) : null
      }
      aside={<DailySignup />}
      kicker={<span className="badge-blind">◐ נקודות עיוורות</span>}
      title="מה שצד אחד לא ראה"
      intro={
        <>
          סיפורים שלפחות {BLINDSPOT_MIN_RATED} מקורות מסווגים סיקרו, ו־{Math.round(BLINDSPOT_SHARE * 100)}%
          ומעלה מהם מאותו צד של המפה.{' '}
          <Link href="/methodology#blindspot" className="u">
            איך זה נקבע
          </Link>
        </>
      }
      stories={top ? rest : stories}
      empty={
        top ? null : (
          <>
            <p className="h-l">אין כרגע נקודות עיוורות</p>
            <p>אף סיפור מהימים האחרונים לא סוקר כמעט רק בצד אחד של המפה.</p>
          </>
        )
      }
    />
  );
}
