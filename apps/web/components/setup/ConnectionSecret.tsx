import type { ConnectionKey, ConnectionsFormState } from '../../lib/types.ts';
import { SecretField } from './SecretField.tsx';

export function ConnectionSecret({
  form,
  name,
  label,
}: {
  form: ConnectionsFormState;
  name: ConnectionKey;
  label: string;
}) {
  return (
    <SecretField
      name={name}
      label={label}
      value={form.values[name] ?? ''}
      stored={form.data.stored.includes(name)}
      fromEnv={form.data.fromEnv.includes(name)}
      cleared={form.cleared.includes(name)}
      disabled={form.locked}
      onChange={(value) => {
        form.setValue(name, value);
      }}
      onClear={(clear) => {
        form.setCleared(name, clear);
      }}
    />
  );
}
