import Link from 'next/link';

import { HOME_PATH } from '../lib/constants.ts';

export default function NotFound() {
  return (
    <main className="px-6 py-10 text-muted-foreground">
      <h1 className="mb-2 text-base font-medium text-ink">Page not found</h1>
      <p>It may have moved, or the link is out of date.</p>
      <Link
        href={HOME_PATH}
        className="mt-4 inline-flex font-medium text-brand"
      >
        Go to mentions
      </Link>
    </main>
  );
}
