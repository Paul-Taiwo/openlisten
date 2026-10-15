import type { ConnectionKey, ConnectionsFormState } from '../../lib/types.ts';
import { SetupField } from './SetupField.tsx';

export function ConnectionText({
  form,
  name,
  label,
  help,
}: {
  form: ConnectionsFormState;
  name: ConnectionKey;
  label: string;
  help?: string;
}) {
  return (
    <SetupField
      id={`connection-${name}`}
      label={label}
      help={help}
      disabled={form.locked}
      value={form.values[name] ?? ''}
      onChange={(event) => {
        form.setValue(name, event.target.value);
      }}
    />
  );
}
