import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'מבזקים | זוויות',
};

export default function MivzakimLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
