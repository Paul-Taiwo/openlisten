import { CAP_DEFAULT_KEYS } from '../constants.ts';
import type {
  DefaultsData,
  DefaultsOutcome,
  DefaultsValues,
} from '../types.ts';

export function defaultsPasswordAsked(
  values: DefaultsValues,
  data: DefaultsData,
  outcome: DefaultsOutcome | null,
): boolean {
  return (
    outcome === 'password' ||
    CAP_DEFAULT_KEYS.some((key) => {
      const typed = (values[key] ?? '').trim();
      const requested = typed === '' ? data.inherited[key] : typed;
      return Number(requested) > Number(data.effective[key]);
    })
  );
}
