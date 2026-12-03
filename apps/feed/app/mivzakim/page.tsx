import { FlashList } from '@/components/story/FlashList';
import { formatFullDate, israelDay } from '@/lib/format';
import { getFlashes } from '@/lib/queries';
import type { Flash } from '@/lib/types';

export const revalidate = 120;
export const metadata = { title: 'מבזקים', description: 'המבזקים האחרונים מכל כלי התקשורת, לפי הסדר.' };

/** Groups flashes by Israel calendar day, newest first. */
function byDay(flashes: Flash[]): { day: string; items: Flash[] }[] {
  const groups = new Map<string, Flash[]>();
  for (const f of flashes) {
    const d = israelDay(f.publishedAt);
    const g = groups.get(d);
    if (g) g.push(f);
    else groups.set(d, [f]);
  }
  return [...groups.entries()].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, items]) => ({ day, items }));
}

export default async function MivzakimPage() {
  const flashes = await getFlashes(120);
  const groups = byDay(flashes);
  return (
    <div className="wrap">
      <header className="page-head">
        <div className="kicker">
          <span className="live-title">
            <span className="dot" /> <b>חי</b>
          </span>
        </div>
        <h1 className="h-xl">מבזקים</h1>
        <p className="lede">העדכונים הקצרים של כלי התקשורת, כפי שפורסמו, מהחדש לישן. מתעדכן כל כמה דקות.</p>
      </header>
      <div className="flash-page">
        {groups.length === 0 ? (
          <div className="empty">
            <p className="h-l">אין מבזקים כרגע</p>
            <p>כשכלי התקשורת יפרסמו עדכונים קצרים, הם יופיעו כאן לפי הסדר.</p>
          </div>
        ) : (
          groups.map((g) => (
            <section key={g.day} className="block">
              <h2 className="sec-title">{formatFullDate(g.items[0].publishedAt)}</h2>
              <FlashList flashes={g.items} day={g.items[0].publishedAt} />
            </section>
          ))
        )}
      </div>
    </div>
  );
}
