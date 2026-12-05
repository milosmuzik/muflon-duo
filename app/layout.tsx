import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Muflon Global Stream | Rock & Metal Radio',
  description: 'Pure melodic hard rock & metal without AI slop. 24/7 global broadcast.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          backgroundColor: '#0b0b0c',
          color: '#f5f5f5',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        {children}
      </body>
    </html>
  );
}
