import { blindspotKicker, OG_SIZE, renderCard } from '@/lib/og/card';
import { getBlindspots } from '@/lib/queries';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'הנקודה העיוורת של היום: סיפור שסוקר כמעט רק בצד אחד של המפה';
export const revalidate = 300;

/** The daily blindspot card: what WhatsApp/Telegram show when /blindspot is shared. */
export default async function Image() {
  const [top] = await getBlindspots();
  if (!top) {
    return renderCard({ kicker: 'נקודות עיוורות', title: 'מה שצד אחד של המפה לא ראה היום' });
  }
  return renderCard({
    kicker: `הנקודה העיוורת של היום · ${blindspotKicker(top.blindspot).replace('נקודה עיוורת: ', '')}`,
    alarm: true,
    title: top.title,
    coverage: top.coverage,
    note: `סוקר ע״י ${top.outlets
      .map((o) => o.name)
      .slice(0, 5)
      .join(', ')}`,
  });
}
