import type { ReactNode } from 'react';

import type { SetupStep } from '../../lib/types.ts';
import { ThemeToggle } from '../ThemeToggle.tsx';
import { Wordmark } from '../Wordmark.tsx';
import { StepNav } from './StepNav.tsx';

export function SetupFrame({
  step,
  draftId,
  children,
}: {
  step: SetupStep;
  draftId: string | null;
  children: ReactNode;
}) {
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="mx-auto flex max-w-[1080px] items-center justify-between px-8 py-6 max-lg:px-4 max-sm:pt-[29px]">
        <Wordmark />
        <ThemeToggle />
      </header>
      <main className="mx-auto grid max-w-[1080px] grid-cols-[minmax(0,1fr)] items-start gap-6 max-lg:px-4 lg:grid-cols-[var(--sidebar-width)_minmax(0,1fr)]">
        <StepNav step={step} draftId={draftId} />
        <div className="min-w-0">{children}</div>
      </main>
    </div>
  );
}
