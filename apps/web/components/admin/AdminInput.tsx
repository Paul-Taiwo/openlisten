import type { AdminField } from '../../lib/types.ts';
import { SetupField } from '../setup/SetupField.tsx';

export function AdminInput({
  field,
  value,
  invalid,
  onChange,
  showKey = true,
}: {
  field: AdminField;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
  showKey?: boolean;
}) {
  return (
    <SetupField
      id={`admin-${field.key}`}
      label={field.label}
      help={`${field.help} ${field.inherited === '' ? 'No default.' : `Default ${field.inherited}.`}${showKey ? ` ${field.key}` : ''}`}
      placeholder={field.inherited}
      value={value}
      aria-invalid={invalid}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
