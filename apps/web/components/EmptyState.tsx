import type { ReactNode } from 'react';

import { Icon } from './Icon.tsx';

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg bg-paper p-8 text-center dark:border">
      <Icon
        name="tray"
        className="mx-auto mb-[18px] size-7 text-muted-foreground"
      />
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mx-auto mt-3 mb-6 max-w-[40ch] text-base text-muted-foreground">
        {body}
      </p>
      {action}
    </div>
  );
}
