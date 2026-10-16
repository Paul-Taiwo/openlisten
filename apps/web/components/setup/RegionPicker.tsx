'use client';

import { cn } from 'cn';

import { CHECKBOX_CLASS } from '../../lib/constants.ts';
import type { PackOption } from '../../lib/types.ts';

export function RegionPicker({
  packs,
  selected,
  onChange,
}: {
  packs: PackOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  if (packs.length === 0)
    return (
      <p className="text-muted-foreground">
        No region packs are turned on for this instance. Ask the instance
        operator to turn one on.
      </p>
    );
  return packs.map((pack) => (
    <label
      key={pack.id}
      className="my-4 flex cursor-pointer items-start gap-4 rounded-md border p-6 max-sm:p-4"
    >
      <input
        type="checkbox"
        checked={selected.includes(pack.id)}
        onChange={(event) => {
          onChange(
            event.target.checked
              ? [...selected, pack.id]
              : selected.filter((code) => code !== pack.id),
          );
        }}
        className={cn('mt-0.5', CHECKBOX_CLASS)}
      />
      <span className="flex size-11 shrink-0 items-center justify-center rounded-md border font-medium text-brand uppercase">
        {pack.id}
      </span>
      <span className="grid gap-2">
        <span className="text-lg font-semibold">{pack.name}</span>
        <span className="text-xs text-muted-foreground">
          {pack.description}
        </span>
        {pack.installed ? (
          <span className="w-fit rounded-sm bg-fill px-2 py-1 text-xs leading-[1.4] font-medium text-brand">
            Labels map to global parents
          </span>
        ) : null}
      </span>
    </label>
  ));
}
