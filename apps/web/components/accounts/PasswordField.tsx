'use client';

import { useState } from 'react';

import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';

export function PasswordField({
  name,
  label,
  autoComplete = 'new-password',
  minLength,
  maxLength,
  help,
  invalid = false,
  describedBy,
  defaultValue,
}: {
  name: string;
  label: string;
  autoComplete?: string;
  minLength?: number;
  maxLength?: number;
  help?: string;
  invalid?: boolean;
  describedBy?: string;
  defaultValue?: string;
}) {
  const [revealed, setRevealed] = useState(false);
  const helpId = help === undefined ? undefined : `${name}-help`;
  return (
    <div className="account-field">
      <Label htmlFor={name}>{label}</Label>
      <div className="flex items-center gap-3">
        <Input
          id={name}
          name={name}
          type={revealed ? 'text' : 'password'}
          autoComplete={autoComplete}
          minLength={minLength}
          maxLength={maxLength}
          required
          defaultValue={defaultValue}
          aria-invalid={invalid}
          aria-describedby={
            [helpId, describedBy].filter(Boolean).join(' ') || undefined
          }
          className="account-input min-w-0 flex-1"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`${revealed ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
          aria-pressed={revealed}
          aria-controls={name}
          onClick={() => {
            setRevealed(!revealed);
          }}
          className="h-[42px] w-[42px] shrink-0 bg-surface max-sm:h-11 max-sm:w-11 dark:border-line dark:bg-surface"
        >
          <Icon name="key" className="size-[18px]" />
        </Button>
      </div>
      {help === undefined ? null : (
        <p id={helpId} className="field-help">
          {help}
        </p>
      )}
    </div>
  );
}
