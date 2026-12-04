import type { MetadataRoute } from 'next';

/** Installable: "add to home screen" opens the site full screen, like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'זוויות חדשות · אותו סיפור, מכל הזוויות',
    short_name: 'זוויות',
    description: 'כל הסיפורים החדשותיים בישראל, מקובצים מכל כלי התקשורת, עם פיזור הסיקור משמאל לימין.',
    lang: 'he',
    dir: 'rtl',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#faf9f6',
    theme_color: '#faf9f6',
    categories: ['news'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'נקודות עיוורות', url: '/blindspot' },
      { name: 'מבזקים', url: '/mivzakim' },
      { name: 'ארכיון', url: '/archive' },
    ],
  };
}
