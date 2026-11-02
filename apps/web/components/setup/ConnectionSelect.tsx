import { SELECT_CLASS } from '../../lib/constants.ts';
import type {
  ConnectionKey,
  ConnectionsFormState,
  SelectOption,
} from '../../lib/types.ts';
import { Label } from '../ui/label.tsx';

export function ConnectionSelect({
  form,
  name,
  label,
  options,
  help,
}: {
  form: ConnectionsFormState;
  name: ConnectionKey;
  label: string;
  options: readonly SelectOption[];
  help?: string;
}) {
  const id = `connection-${name}`;
  return (
    <div className="field-stack">
      <Label htmlFor={id} className="field-label">
        {label}
      </Label>
      <select
        id={id}
        disabled={form.locked}
        value={form.values[name] ?? ''}
        aria-describedby={help === undefined ? undefined : `${id}-help`}
        onChange={(event) => {
          form.setValue(name, event.target.value);
        }}
        className={SELECT_CLASS}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {help === undefined ? null : (
        <p id={`${id}-help`} className="field-help">
          {help}
        </p>
      )}
    </div>
  );
}
