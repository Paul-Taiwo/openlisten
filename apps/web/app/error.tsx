'use client';

import { Button } from '../components/ui/button.tsx';

export default function PageError({ reset }: { reset: () => void }) {
  return (
    <main className="px-6 py-10 text-muted-foreground">
      <h1 className="mb-2 text-base font-medium text-ink">
        This page could not be loaded
      </h1>
      <p>Check the connection and retry.</p>
      <Button variant="outline" className="mt-4 h-8" onClick={reset}>
        Retry
      </Button>
    </main>
  );
}
