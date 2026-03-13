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
      <body className="min-h-screen text-gray-100 font-sans dir-rtl bg-gradient-to-b from-[#1a1a1c] via-[#121214] to-[#0a0a0c]">
        {children}
      </body>
    </html>
  );
}
