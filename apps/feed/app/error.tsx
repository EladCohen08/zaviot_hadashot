'use client';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4">
      <h1 className="text-2xl font-bold text-surface-900">שגיאה</h1>
      <p className="mt-2 text-surface-600">{error?.message ?? 'משהו השתבש'}</p>
      <button
        onClick={() => reset()}
        className="mt-4 rounded-lg bg-accent px-4 py-2 text-white hover:bg-accent-hover"
      >
        נסה שוב
      </button>
    </div>
  );
}
