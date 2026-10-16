import {
  CHECKBOX_CLASS,
  SELECT_CLASS,
  X_POLL_INTERVAL_OPTIONS,
} from '../../lib/constants.ts';
import type { IntervalDefaults } from '../../lib/types.ts';
import { Label } from '../ui/label.tsx';

export function IntervalChoice({
  id,
  label,
  value,
  effective,
  defaults,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: number | null;
  effective: number;
  defaults: IntervalDefaults;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  const shown = value ?? defaults.workspaceMinutes;
  const held = value !== null && value < defaults.floorMinutes;
  return (
    <div className="field-stack">
      <Label htmlFor={id} className="field-label">
        {label}
      </Label>
      <select
        id={id}
        value={shown}
        disabled={disabled || value === null}
        aria-describedby={`${id}-help`}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
        className={SELECT_CLASS}
      >
        {X_POLL_INTERVAL_OPTIONS.some(
          (option) => option.minutes === shown,
        ) ? null : (
          <option value={shown}>{`Every ${String(shown)} minutes`}</option>
        )}
        {X_POLL_INTERVAL_OPTIONS.map((option) => (
          <option key={option.minutes} value={option.minutes}>
            {option.label}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={value === null}
          disabled={disabled}
          onChange={(event) => {
            onChange(event.target.checked ? null : effective);
          }}
          className={CHECKBOX_CLASS}
        />
        {`Use workspace default (every ${String(defaults.workspaceMinutes)} minutes)`}
      </label>
      <p id={`${id}-help`} className="field-help">
        {held
          ? `Saved as every ${String(value)} minutes. Polls every ${String(defaults.floorMinutes)} minutes, the instance minimum.`
          : `Instance minimum: every ${String(defaults.floorMinutes)} minutes.`}
      </p>
    </div>
  );
}
