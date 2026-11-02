export function capValue(
  typed: string,
  edited: boolean,
  custom: boolean,
  shown: number,
): number | null {
  if (typed.trim() === '') return Number.NaN;
  if (!edited) return custom ? shown : null;
  return Number(typed);
}
