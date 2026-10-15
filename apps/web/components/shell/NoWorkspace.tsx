import Link from 'next/link';

import { ACCOUNT_PATH } from '../../lib/constants.ts';
import { Wordmark } from '../Wordmark.tsx';

export function NoWorkspace() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-3 px-6">
      <Wordmark className="font-bold" />
      <h1 className="mt-6 text-xl font-semibold">You’re not in a workspace</h1>
      <p className="text-muted-foreground">
        Your account has no workspace yet. Ask whoever runs this Openlisten
        instance to add you.
      </p>
      <Link href={ACCOUNT_PATH} className="font-semibold text-brand">
        Open your account
      </Link>
    </main>
  );
}
