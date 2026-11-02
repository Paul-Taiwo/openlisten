import { CONNECTION_KEYS } from '../constants.ts';
import type { ConnectionKey, ConnectionsFormState } from '../types.ts';

export function pickChange(
  change: ConnectionsFormState['change'],
  keys: readonly ConnectionKey[],
  inside: boolean,
): ConnectionsFormState['change'] {
  const picked = (key: ConnectionKey) => keys.includes(key) === inside;
  const set: Partial<Record<ConnectionKey, string>> = {};
  for (const key of CONNECTION_KEYS) {
    const value = change.set[key];
    if (value !== undefined && picked(key)) set[key] = value;
  }
  return { set, clear: change.clear.filter(picked) };
}
