import { cn } from 'cn';
import type { ReactNode } from 'react';

import { SOURCE_NAMES } from '../../lib/constants.ts';
import type { SourceType } from '../../lib/types.ts';
import { SourceMark } from '../feed/SourceMark.tsx';

export function SourceRow({
  type,
  detail,
  status,
  ready,
  control,
  children,
}: {
  type: SourceType;
  detail: string;
  status: string;
  ready: boolean;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="setting-row items-start">
      <div className="grid min-w-0 grow gap-3">
        <div>
          <b className="flex items-center gap-2 font-semibold">
            <SourceMark sourceType={type} />
            {SOURCE_NAMES[type]}
          </b>
          <p className="setting-detail">{detail}</p>
        </div>
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className={cn('tag', ready && 'text-brand')}>{status}</span>
        {control}
      </div>
    </div>
  );
}
