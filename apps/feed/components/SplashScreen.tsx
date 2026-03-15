'use client';
import { useEffect, useState } from 'react';
const FADE_MS = 600;
export function SplashScreen() {
  const [phase, setPhase] = useState<'show' | 'fade' | 'gone'>('show');
  useEffect(() => {
    const startFade = () => setPhase('fade');
    if (document.readyState === 'complete') {
      const t = setTimeout(startFade, 800);
      return () => clearTimeout(t);
    }
    const onLoad = () => setTimeout(startFade, 600);
    window.addEventListener('load', onLoad);
    const fallback = setTimeout(startFade, 2200);
    return () => { window.removeEventListener('load', onLoad); clearTimeout(fallback); };
  }, []);
  useEffect(() => {
    if (phase !== 'fade') return;
    const t = setTimeout(() => setPhase('gone'), FADE_MS);
    return () => clearTimeout(t);
  }, [phase]);
  if (phase === 'gone') return null;
  return (
    <div
      className="fixed inset-0 z-[100] transition-opacity ease-out"
      style={{
        opacity: phase === 'show' ? 1 : 0,
        transitionDuration: `${FADE_MS}ms`,
        pointerEvents: phase === 'fade' ? 'none' : 'auto',
        backgroundImage: 'url(/logo_stylish.png)',
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
      aria-hidden
    />
  );
}
