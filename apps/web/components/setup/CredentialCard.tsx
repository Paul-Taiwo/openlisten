import { cn } from 'cn';
import type { ReactNode } from 'react';

import type { SourceType } from '../../lib/types.ts';
import { SourceMark } from '../feed/SourceMark.tsx';

export function CredentialCard({
  source,
  title,
  detail,
  configured,
  children,
  test,
}: {
  source?: SourceType;
  title: string;
  detail?: string;
  configured?: boolean;
  children: ReactNode;
  test?: ReactNode;
}) {
  return (
    <section className="rounded-md border p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-medium">
            {source === undefined ? null : <SourceMark sourceType={source} />}
            {title}
          </h2>
          {detail === undefined ? null : (
            <p className="text-xs text-muted-foreground">{detail}</p>
          )}
        </div>
        {configured === undefined ? null : (
          <span
            className={cn(
              'shrink-0 rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium',
              configured ? 'text-brand' : 'text-ink',
            )}
          >
            {configured ? 'Configured' : 'Optional'}
          </span>
        )}
      </div>
      <div className="mt-4 grid gap-4">{children}</div>
      {test === undefined ? null : (
        <div className="mt-3 flex items-center gap-3">{test}</div>
      )}
    </section>
  );
}
