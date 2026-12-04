import { blindspotKicker, OG_SIZE, renderCard } from '@/lib/og/card';
import { getStory } from '@/lib/queries';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = 'פיזור הסיקור של הסיפור בין שמאל, מרכז וימין';
export const revalidate = 300;

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const story = await getStory((await params).id);
  if (!story) return renderCard({ kicker: 'זוויות חדשות', title: 'אותו סיפור, מכל הזוויות' });
  const names = story.outlets.map((o) => o.name);
  const who =
    names.length > 5 ? `${names.slice(0, 5).join(', ')} ועוד ${names.length - 5}` : names.join(', ');
  return renderCard({
    kicker: story.blindspot ? blindspotKicker(story.blindspot) : `${story.coverage.total} מקורות סיקרו`,
    alarm: !!story.blindspot,
    title: story.title,
    coverage: story.coverage,
    note: who,
  });
}
