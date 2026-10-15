import { CHECKBOX_CLASS } from '../../lib/constants.ts';

export function ListenTick({
  label,
  checked,
  blocked,
  onChange,
}: {
  label: string;
  checked: boolean;
  blocked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="grid gap-1">
      <label className="flex items-center gap-2 font-medium max-sm:min-h-11">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
          className={CHECKBOX_CLASS}
        />
        {label}
      </label>
      {checked && blocked ? (
        <p className="text-xs text-(--warning)">
          Not polling: credentials missing.
        </p>
      ) : null}
    </div>
  );
}
