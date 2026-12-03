import type { Metadata } from 'next';
import { ListPage } from '@/components/story/ListPage';
import { searchStories } from '@/lib/queries';

type Props = { searchParams: Promise<{ q?: string | string[] }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const q = (await searchParams).q;
  const term = typeof q === 'string' ? q.trim() : '';
  return { title: term ? `חיפוש: ${term}` : 'חיפוש', robots: { index: false } };
}

export default async function SearchPage({ searchParams }: Props) {
  const raw = (await searchParams).q;
  const q = typeof raw === 'string' ? raw.trim() : '';
  const stories = q.length >= 2 ? await searchStories(q) : [];
  return (
    <ListPage
      title={q ? `תוצאות עבור ״${q}״` : 'חיפוש'}
      intro={
        <form action="/search" role="search" className="search search-page">
          <label htmlFor="q2" className="sr-only">
            חיפוש
          </label>
          <input id="q2" name="q" type="search" defaultValue={q} placeholder="חיפוש סיפור, מקור או נושא" />
        </form>
      }
      stories={stories}
      empty={<p>{q.length >= 2 ? 'לא נמצאו סיפורים. נסו מילה אחרת.' : 'הקלידו לפחות שתי אותיות.'}</p>}
    />
  );
}
