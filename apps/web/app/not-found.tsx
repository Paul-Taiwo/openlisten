import { Icon } from '../components/Icon.tsx';
import Link from 'next/link';

import { HOME_PATH } from '../lib/constants.ts';

export default function NotFound() {
  return (
    <main className="px-6 py-10 text-muted-foreground">
      <span className="mb-5 grid size-12 place-items-center rounded-xl bg-fill text-brand">
        <Icon name="magnifying-glass" className="size-6" />
      </span>
      <h1 className="mb-2 text-xl font-semibold text-ink">Page not found</h1>
      <p>It may have moved, or the link is out of date.</p>
      <Link
        href={HOME_PATH}
        className="mt-5 inline-flex min-h-9 items-center font-medium text-brand max-sm:min-h-11"
      >
        Go to mentions
      </Link>
    </main>
  );
}
