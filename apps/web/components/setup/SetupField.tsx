import type { ComponentProps } from 'react';

import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function SetupField({
  id,
  label,
  help,
  error,
  ...input
}: ComponentProps<'input'> & {
  id: string;
  label: string;
  help?: string;
  error?: string;
}) {
  const described = [
    ...(error === undefined ? [] : [`${id}-error`]),
    ...(help === undefined ? [] : [`${id}-help`]),
  ];
  return (
    <div className="grid content-start gap-[7px]">
      <Label htmlFor={id} className="leading-normal font-medium">
        {label}
      </Label>
      <Input
        id={id}
        aria-describedby={
          described.length === 0 ? undefined : described.join(' ')
        }
        aria-invalid={error === undefined ? undefined : true}
        className="h-[42px] rounded-lg bg-(--field-surface) px-3 max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)] dark:bg-(--field-surface)"
        {...input}
      />
      {error === undefined ? null : (
        <p id={`${id}-error`} role="alert" className="field-help text-danger">
          {error}
        </p>
      )}
      {help === undefined ? null : (
        <p id={`${id}-help`} className="field-help">
          {help}
        </p>
      )}
    </div>
  );
}
