import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'דף לא נמצא | זוויות',
};

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4">
      <h1 className="text-2xl font-bold text-surface-900">404</h1>
      <p className="mt-2 text-surface-600">הדף לא נמצא</p>
      <a href="/" className="mt-4 text-[13px] text-[#6b7280] hover:text-[#9ca3af] hover:underline">
        <span aria-hidden>→</span> ראשי
      </a>
    </div>
  );
}
