import Link from 'next/link';
import { OutletName, Swatch } from '@/components/ui/Outlet';
import { formatDayMonth } from '@/lib/format';
import { LEAN_LABEL } from '@/lib/lean';
import { getSources } from '@/lib/queries';
import type { Lean, SourceRow } from '@/lib/types';

export const revalidate = 3600;
export const metadata = {
  title: 'מקורות ובעלות',
  description: 'כל כלי התקשורת שזוויות חדשות קוראת, הנטייה שלהם ומי הבעלים.',
};

const GROUPS: { lean: Lean | null; title: string }[] = [
  { lean: 'left', title: 'שמאל ומרכז־שמאל' },
  { lean: 'center', title: 'מרכז' },
  { lean: 'right', title: 'ימין ומרכז־ימין' },
  { lean: null, title: 'ללא סיווג (מגזרי, ספורט, כלכלה, רשמי)' },
];

function Table({ rows }: { rows: SourceRow[] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>מקור</th>
          <th className="hide-m">מגזר</th>
          <th>בעלות</th>
          <th className="n">סיפורים</th>
          <th className="n hide-m">נראה לאחרונה</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.outlet.id}>
            <td className="name">
              <Swatch lean={r.outlet.lean} />
              <OutletName outlet={r.outlet} />
            </td>
            <td className="hide-m muted">{r.outlet.sector ?? '—'}</td>
            <td className="muted">{r.outlet.owner ? <bdi>{r.outlet.owner}</bdi> : '—'}</td>
            <td className="n">{r.storyCount}</td>
            <td className="n hide-m muted">{r.lastSeenAt ? formatDayMonth(r.lastSeenAt) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default async function SourcesPage() {
  const rows = await getSources();
  return (
    <div className="wrap">
      <header className="page-head">
        <div className="kicker">
          <b>{rows.length} מקורות</b>
        </div>
        <h1 className="h-xl">מי מספר לנו את החדשות</h1>
        <p className="lede">
          כל כלי התקשורת שאנחנו קוראים, איפה הם יושבים על המפה ומי הבעלים. הסיווג הוא החלטה עריכתית שמבוססת על
          מקורות ציבוריים.{' '}
          <Link href="/methodology#lean" className="u">
            איך מסווגים
          </Link>
        </p>
        <div className="legend-row">
          {(['left', 'center', 'right'] as const).map((l) => (
            <span key={l}>
              <Swatch lean={l} />
              {LEAN_LABEL[l]}
            </span>
          ))}
          <span>
            <Swatch lean={null} />
            ללא סיווג
          </span>
        </div>
      </header>
      <div className="sources">
        {GROUPS.map((g) => {
          const part = rows.filter((r) => r.outlet.lean === g.lean);
          if (part.length === 0) return null;
          return (
            <section key={g.title} className="block">
              <h2 className="sec-title">
                {g.title} <span className="num">{part.length}</span>
              </h2>
              <Table rows={part} />
            </section>
          );
        })}
      </div>
    </div>
  );
}
