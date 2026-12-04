import { OG_SIZE, renderCard } from '@/lib/og/card';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'זוויות חדשות: אותו סיפור, מכל הזוויות';

export default async function Image() {
  return renderCard({
    kicker: 'כל החדשות בישראל, מקובצות לסיפורים',
    title: 'אותו סיפור, מכל הזוויות: מי סיקר, איך כל צד ניסח, ומה צד אחד פספס',
    coverage: { left: 3, center: 4, right: 3, unrated: 0, total: 10 },
    note: 'יותר מ־40 כלי תקשורת, משמאל לימין',
  });
}
