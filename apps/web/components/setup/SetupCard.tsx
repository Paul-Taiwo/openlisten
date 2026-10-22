import type { ReactNode } from 'react';

export function SetupCard({
  title,
  lead,
  children,
}: {
  title: string;
  lead: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg bg-paper p-8 max-lg:p-6 max-sm:p-4 dark:border">
      <h1 className="text-xl leading-[1.4] font-semibold text-balance">
        {title}
      </h1>
      <p className="mt-3 mb-6 max-w-[65ch] text-base leading-[1.7] text-pretty text-muted-foreground">
        {lead}
      </p>
      {children}
    </section>
  );
}
