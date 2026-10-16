import type { InstanceField } from '../../lib/types.ts';
import { SetupField } from '../setup/SetupField.tsx';

export function InstanceInput({
  field,
  value,
  invalid,
  onChange,
}: {
  field: InstanceField;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <SetupField
      id={`instance-${field.key}`}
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
