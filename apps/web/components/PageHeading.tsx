import type { ReactNode } from 'react';

export function PageHeading({
  title,
  description,
  aside,
}: {
  title: string;
  description: string;
  aside?: ReactNode;
}) {
  return (
    <div className="mb-6 flex items-start justify-between gap-6">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="mt-2 text-base leading-[1.6] text-muted-foreground max-sm:text-sm">
          {description}
        </p>
      </div>
      {aside}
    </div>
  );
}
