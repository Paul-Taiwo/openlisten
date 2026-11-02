import type { Metadata } from 'next';
import { Hanken_Grotesk, IBM_Plex_Mono } from 'next/font/google';
import type { ReactNode } from 'react';

import { ToastProvider } from '../components/toast/ToastProvider.tsx';
import { APP_DESCRIPTION } from '../lib/constants.ts';
import { currentTheme } from '../lib/theme/currentTheme.ts';
import './globals.css';

const hanken = Hanken_Grotesk({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-hanken',
});

const plexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400'],
  variable: '--font-plex-mono',
});

export const metadata: Metadata = {
  title: { default: 'Openlisten', template: '%s · Openlisten' },
  description: APP_DESCRIPTION,
  openGraph: {
    title: 'Openlisten',
    description: APP_DESCRIPTION,
    siteName: 'Openlisten',
    type: 'website',
  },
  twitter: {
    card: 'summary',
    title: 'Openlisten',
    description: APP_DESCRIPTION,
  },
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <html
      lang="en"
      data-theme={await currentTheme()}
      className={`${hanken.variable} ${plexMono.variable}`}
    >
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
