import type { Metadata } from 'next';
import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Zaviot | חדשות ממקורות רבים',
  description: 'צפה באותו סיפור מכל המקורות — כמו Ground News בעברית.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="he" dir="rtl">
      <body className="min-h-screen text-zinc-200 dir-rtl bg-[#0A0A0A]">
        {children}
      </body>
    </html>
  );
}
