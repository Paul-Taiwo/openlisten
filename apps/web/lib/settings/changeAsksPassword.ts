import { SENSITIVE_SETTINGS_KEYS } from '../constants.ts';
import type { ConnectionsFormState } from '../types.ts';

const sensitive = (key: string) =>
  SENSITIVE_SETTINGS_KEYS.some((name) => name === key);

export function changeAsksPassword({
  set,
  clear,
}: ConnectionsFormState['change']): boolean {
  return (
    Object.entries(set).some(
      ([key, value]) => sensitive(key) && value !== '',
    ) || clear.some(sensitive)
  );
}
