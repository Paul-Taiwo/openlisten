import { cn } from 'cn';

import { SOURCE_ICONS } from '../../lib/constants.ts';
import type { SourceType } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';

export function SourceMark({
  sourceType,
  className,
}: {
  sourceType: SourceType;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'grid size-6 shrink-0 place-items-center rounded-sm',
        sourceType === 'lobsters' ? 'bg-(--lobsters-plate)' : null,
        className,
      )}
      style={{ color: `var(--source-${sourceType})` }}
    >
      <Icon
        set="brand"
        name={SOURCE_ICONS[sourceType]}
        className="size-[18px]"
      />
    </span>
  );
}
