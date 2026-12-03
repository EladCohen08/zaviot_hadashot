import type { Flash } from '@/lib/types';
import { When } from '../ui/When';

export function FlashList({ flashes, day }: { flashes: Flash[]; day: string | null }) {
  return (
    <ul>
      {flashes.map((f) => (
        <li key={f.id} className="flash">
          <span className="tm num">
            <When at={f.publishedAt} day={day} />
          </span>
          <div>
            <a href={f.url} target="_blank" rel="noopener noreferrer">
              {f.title}
            </a>
            <span className="src">{f.outlet.name}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
