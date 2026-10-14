import type { ConnectionKey } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { SetupField } from './SetupField.tsx';

export function SecretField({
  name,
  label,
  value,
  stored,
  fromEnv,
  cleared,
  disabled,
  onChange,
  onClear,
}: {
  name: ConnectionKey;
  label: string;
  value: string;
  stored: boolean;
  fromEnv: boolean;
  cleared: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  onClear: (cleared: boolean) => void;
}) {
  let placeholder = '';
  if (stored && !cleared) placeholder = 'Saved. Type to replace it.';
  else if (fromEnv) placeholder = 'Set in .env. Type to save a different one.';
  return (
    <div className="grid gap-1">
      <SetupField
        id={`connection-${name}`}
        label={label}
        type="password"
        autoComplete="off"
        placeholder={placeholder}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {stored ? (
        <Button
          type="button"
          variant="ghost"
          disabled={disabled}
          onClick={() => {
            onClear(!cleared);
          }}
          className="h-7 w-fit px-0 text-xs text-brand hover:bg-transparent"
        >
          {cleared ? 'Keep the saved key' : 'Remove the saved key'}
        </Button>
      ) : null}
    </div>
  );
}
