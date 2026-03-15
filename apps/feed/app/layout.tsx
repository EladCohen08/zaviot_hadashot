import type { Metadata } from 'next';
import './globals.css';
import { SplashScreen } from '@/components/SplashScreen';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'זוויות חדשות',
  description: 'צפה באותו סיפור מכל המקורות — כמו Ground News בעברית.',
  icons: { icon: '/favicon.ico', apple: '/favicon.png' },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="he" dir="rtl">
      <head>
        <link href="https://fonts.googleapis.com/css2?family=Heebo:wght@200;300;400;500;600&display=swap" rel="stylesheet" />
      </head>
      <body className="min-h-screen overflow-visible text-zinc-200 dir-rtl bg-[#0A0A0A]">
        <SplashScreen />
        {children}
      </body>
    </html>
  );
}
