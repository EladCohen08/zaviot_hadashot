import Link from 'next/link';

export const metadata = { title: 'הדף לא נמצא' };

export default function NotFound() {
  return (
    <div className="wrap empty">
      <p className="kicker" style={{ justifyContent: 'center' }}>
        404
      </p>
      <h1 className="h-l">הדף הזה לא נמצא</h1>
      <p>
        ייתכן שהסיפור אוחד עם סיפור אחר.{' '}
        <Link href="/" className="u">
          לעמוד הראשי
        </Link>
      </p>
    </div>
  );
}
