import { Analytics } from '@vercel/analytics/next';
import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { SiteFooter, SiteHeader } from '@/components/site/SiteHeader';
import { THEME_SCRIPT } from '@/components/site/ThemeToggle';
import { getSiteStats } from '@/lib/queries';
import { SITE_URL } from '@/lib/site';
import type { SiteStats } from '@/lib/types';
import './globals.css';

// Self-hosted (app/fonts/README.md): the build never needs the network. Both are variable fonts, one woff2 each
// with the Hebrew and Latin glyphs, covering every weight we use.
const serif = localFont({
  src: './fonts/FrankRuhlLibre-hebrew-latin.woff2',
  weight: '300 900',
  variable: '--font-serif',
  display: 'swap',
  fallback: ['Noto Serif Hebrew', 'Georgia', 'serif'],
});

const sans = localFont({
  src: './fonts/Heebo-hebrew-latin.woff2',
  weight: '100 900',
  variable: '--font-sans',
  display: 'swap',
  fallback: ['Assistant', 'system-ui', 'sans-serif'],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: 'זוויות חדשות',
  appleWebApp: { title: 'זוויות', capable: true, statusBarStyle: 'default' },
  title: { default: 'זוויות חדשות · אותו סיפור, מכל הזוויות', template: '%s · זוויות חדשות' },
  description:
    'כל הסיפורים החדשותיים בישראל, מקובצים מכל כלי התקשורת, עם פיזור הסיקור משמאל לימין ומה שכל צד מדגיש.',
  openGraph: { locale: 'he_IL', siteName: 'זוויות חדשות', type: 'website' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf9f6' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0e0d' },
  ],
};

async function safeStats(): Promise<SiteStats | null> {
  try {
    return await getSiteStats();
  } catch (e) {
    console.error('layout: site stats unavailable', e);
    return null;
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const stats = await safeStats();
  return (
    <html lang="he" dir="rtl" className={`${serif.variable} ${sans.variable}`} suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: constant theme bootstrap, no user input */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <SiteHeader stats={stats} />
        <main id="main">{children}</main>
        <SiteFooter />
        {/* Vercel Web Analytics: cookieless, no personal data, so no consent banner. */}
        <Analytics />
      </body>
    </html>
  );
}
