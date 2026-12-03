'use client';

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="he" dir="rtl">
      <body
        style={{
          fontFamily: 'system-ui, sans-serif',
          background: '#faf9f6',
          color: '#111',
          textAlign: 'center',
          padding: '15vh 24px',
        }}
      >
        <h1 style={{ fontSize: 28, marginBottom: 8 }}>משהו השתבש</h1>
        <p style={{ color: '#6e6b66' }}>האתר לא הצליח להיטען. אפשר לנסות שוב בעוד רגע.</p>
        <button
          type="button"
          onClick={() => reset()}
          style={{ marginTop: 18, padding: '6px 16px', border: '1px solid #111', borderRadius: 999 }}
        >
          לנסות שוב
        </button>
      </body>
    </html>
  );
}
