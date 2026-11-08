import type { ConnectionKey, ConnectionsFormState } from '../../lib/types.ts';
import { SecretField } from './SecretField.tsx';

export function ConnectionSecret({
  form,
  name,
  label,
  error,
}: {
  form: ConnectionsFormState;
  name: ConnectionKey;
  label: string;
  error?: string;
}) {
  return (
    <SecretField
      name={name}
      label={label}
      value={form.values[name] ?? ''}
      stored={form.data.stored.includes(name)}
      cleared={form.cleared.includes(name)}
      disabled={form.locked}
      error={error}
      onChange={(value) => {
        form.setValue(name, value);
      }}
      onClear={(clear) => {
        form.setCleared(name, clear);
      }}
    />
  );
}
