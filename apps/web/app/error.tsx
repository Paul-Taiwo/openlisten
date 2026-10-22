'use client';

import { Icon } from '../components/Icon.tsx';

import { Button } from '../components/ui/button.tsx';

export default function PageError({ reset }: { reset: () => void }) {
  return (
    <main className="px-6 py-10 text-muted-foreground">
      <span className="mb-5 grid size-12 place-items-center rounded-xl bg-fill text-brand">
        <Icon name="warning" className="size-6" />
      </span>
      <h1 className="mb-2 text-xl font-semibold text-ink">
        This page could not be loaded
      </h1>
      <p>Check the connection and retry.</p>
      <Button
        variant="outline"
        className="mt-5 h-9 max-sm:h-11"
        onClick={reset}
      >
        Retry
      </Button>
    </main>
  );
}
