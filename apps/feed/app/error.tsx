'use client';

import { useEffect } from 'react';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="wrap empty">
      <h1 className="h-l">משהו השתבש</h1>
      <p>לא הצלחנו לטעון את העמוד. אפשר לנסות שוב בעוד רגע.</p>
      <p style={{ marginTop: 18 }}>
        <button type="button" className="btn" onClick={() => reset()}>
          לנסות שוב
        </button>
      </p>
    </div>
  );
}
