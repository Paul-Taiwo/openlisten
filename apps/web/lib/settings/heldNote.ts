import type { DefaultsData, DefaultsKey } from '../types.ts';

export function heldNote(data: DefaultsData, key: DefaultsKey): string | null {
  const requested = Number(data.values[key]);
  const effective = Number(data.effective[key]);
  return data.stored.includes(key) &&
    Number.isFinite(requested) &&
    Number.isFinite(effective) &&
    requested !== effective
    ? `Saved as ${String(requested)}. The instance limit holds it at ${String(effective)}.`
    : null;
}
