import Link from 'next/link';
import { blindspotBadge, blindspotGap } from '@/lib/lean';
import type { StoryListItem } from '@/lib/types';
import { LeanBar } from '../ui/LeanBar';

export function BlindspotCard({ story }: { story: StoryListItem }) {
  if (!story.blindspot) return null;
  const names = story.outlets.map((o) => o.name);
  const listed =
    names.length > 4 ? `${names.slice(0, 4).join(', ')} ועוד ${names.length - 4}` : names.join(', ');
  return (
    <div className="blind-card">
      <span className="badge-blind">◐ {blindspotBadge(story.blindspot, story.coverage)}</span>
      <h3 className="h-s">
        <Link href={`/story/${story.id}`} className="hl-link stretch">
          {story.title}
        </Link>
      </h3>
      <LeanBar coverage={story.coverage} size="thin" />
      <p>
        {story.coverage.total} מקורות: {listed}. {blindspotGap(story.coverage, story.blindspot)}
      </p>
    </div>
  );
}
