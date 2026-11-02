import type { AdminField } from '../../lib/types.ts';
import { SetupField } from '../setup/SetupField.tsx';

export function AdminInput({
  field,
  value,
  invalid,
  onChange,
}: {
  field: AdminField;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <SetupField
      id={`admin-${field.key}`}
      label={field.label}
      help={`${field.help} ${field.inherited === '' ? 'No default.' : `Default ${field.inherited}.`} ${field.key}`}
      placeholder={field.inherited}
      value={value}
      aria-invalid={invalid}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}
