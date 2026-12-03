import Link from 'next/link';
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
  return (
    <ListPage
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
      stories={stories}
      empty={
        <>
          <p className="h-l">אין כרגע נקודות עיוורות</p>
          <p>אף סיפור מהימים האחרונים לא סוקר כמעט רק בצד אחד של המפה.</p>
        </>
      }
    />
  );
}
