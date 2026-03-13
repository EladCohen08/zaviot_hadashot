export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4">
      <h1 className="text-2xl font-bold text-surface-900">404</h1>
      <p className="mt-2 text-surface-600">הדף לא נמצא</p>
      <a href="/" className="mt-4 text-accent hover:underline">
        חזרה לדף הבית
      </a>
    </div>
  );
}
