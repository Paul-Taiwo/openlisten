import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { INBOX_TITLE } from '../../../lib/constants.ts';
import './inbox.css';

export const metadata: Metadata = {
  title: INBOX_TITLE,
};

export default function InboxLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div id="inbox-root">{children}</div>
      </body>
    </html>
  );
}
