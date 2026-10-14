import type { ComponentProps } from 'react';

import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function SetupField({
  id,
  label,
  help,
  ...input
}: ComponentProps<'input'> & { id: string; label: string; help?: string }) {
  return (
    <div className="grid gap-[7px]">
      <Label htmlFor={id} className="leading-normal font-medium">
        {label}
      </Label>
      <Input
        id={id}
        aria-describedby={help === undefined ? undefined : `${id}-help`}
        className="h-[37.5px] rounded-sm bg-(--field-surface) px-3 max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)] dark:bg-(--field-surface)"
        {...input}
      />
      {help === undefined ? null : (
        <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  );
}
