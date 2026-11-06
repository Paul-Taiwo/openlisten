import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

import {
  MOTION_CLASS_SCRIPT,
  SITE_DESCRIPTION,
  SITE_ICON,
  SITE_THEME_COLOR,
  SITE_TITLE,
} from '../../lib/constants.ts';
import './site.css';

export const metadata: Metadata = {
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: { icon: { url: SITE_ICON, type: 'image/svg+xml' } },
};

export const viewport: Viewport = {
  themeColor: SITE_THEME_COLOR,
};

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: MOTION_CLASS_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
