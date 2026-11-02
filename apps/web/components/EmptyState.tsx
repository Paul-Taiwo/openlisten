import type { ReactNode } from 'react';

import { Icon } from './Icon.tsx';
import { StateIllustration } from './StateIllustration.tsx';

export function EmptyState({
  title,
  body,
  action,
  illustration,
}: {
  title: string;
  body: string;
  action?: ReactNode;
  illustration?: Parameters<typeof StateIllustration>[0]['name'];
}) {
  return (
    <div className="flex min-h-[min(480px,60dvh)] flex-col items-center justify-center rounded-lg bg-paper p-8 text-center dark:border">
      {illustration === undefined ? (
        <Icon
          name="tray"
          className="mx-auto mb-[18px] size-7 text-muted-foreground"
        />
      ) : (
        <StateIllustration name={illustration} centered />
      )}
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="mx-auto mt-3 mb-6 max-w-[40ch] text-base text-muted-foreground">
        {body}
      </p>
      {action}
    </div>
  );
}
