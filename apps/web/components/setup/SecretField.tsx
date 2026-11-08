import { SAVED_SECRET_HELP, SAVED_SECRET_MASK } from '../../lib/constants.ts';
import type { ConnectionKey } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { SetupField } from './SetupField.tsx';

export function SecretField({
  name,
  label,
  value,
  stored,
  cleared,
  disabled,
  error,
  onChange,
  onClear,
}: {
  name: ConnectionKey;
  label: string;
  value: string;
  stored: boolean;
  cleared: boolean;
  disabled: boolean;
  error?: string;
  onChange: (value: string) => void;
  onClear: (cleared: boolean) => void;
}) {
  const kept = stored && !cleared;
  return (
    <div className="grid gap-1">
      <SetupField
        id={`connection-${name}`}
        label={label}
        type="password"
        autoComplete="off"
        placeholder={kept ? SAVED_SECRET_MASK : ''}
        help={kept && error === undefined ? SAVED_SECRET_HELP : undefined}
        disabled={disabled}
        error={error}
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
