export function LogoMark({ className = 'mark' }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 34 34"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M5 29 L29 29" />
      <path d="M5 29 L24 6" />
      <path d="M13 29 A 9 9 0 0 0 10.6 22.6" strokeWidth="2" />
    </svg>
  );
}
