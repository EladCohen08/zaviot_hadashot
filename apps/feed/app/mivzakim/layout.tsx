import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'כל המבזקים | Zaviot',
};

export default function MivzakimLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
