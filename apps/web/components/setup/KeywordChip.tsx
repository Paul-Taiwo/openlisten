import { cn } from 'cn';

import { CHECKBOX_CLASS } from '../../lib/constants.ts';

export function KeywordChip({
  term,
  kept,
  disabled,
  onChange,
}: {
  term: string;
  kept: boolean;
  disabled: boolean;
  onChange: (kept: boolean) => void;
}) {
  return (
    <label
      className={cn(
        'flex h-9 items-center gap-2 rounded-md border px-3',
        kept && 'border-(--field-line) bg-selected',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer',
      )}
    >
      <input
        type="checkbox"
        checked={kept}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
        className={CHECKBOX_CLASS}
      />
      {term}
    </label>
  );
}
