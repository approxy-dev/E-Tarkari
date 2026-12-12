import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'E-Tarkari — Fresh vegetables, delivered',
  description:
    'Order fresh vegetables online in Nepal. English and Nepali. Cash on delivery, eSewa and Khalti.',
  alternates: {
    canonical: '/',
    languages: { en: '/en', ne: '/ne' },
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
