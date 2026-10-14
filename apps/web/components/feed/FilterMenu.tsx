'use client';

import { cn } from 'cn';

import type { FilterOption } from '../../lib/types.ts';
import { ChoiceMenu } from '../ChoiceMenu.tsx';
import { Icon } from '../Icon.tsx';

export function FilterMenu({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: FilterOption[];
  onChange: (value: string) => void;
}) {
  const [first] = options;
  const active = first !== undefined && value !== first.value;
  return (
    <ChoiceMenu
      title={label}
      value={value}
      options={options}
      onChange={onChange}
    >
      <button
        type="button"
        className={cn(
          'flex h-8 items-center gap-1 rounded-md bg-fill px-2 py-1 text-xs font-medium hover:bg-hover max-sm:h-10',
          active && 'bg-selected text-brand',
        )}
      >
        {label}
        <Icon name="caret-down" className="size-3" />
      </button>
    </ChoiceMenu>
  );
}
