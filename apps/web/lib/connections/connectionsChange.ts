import { CONNECTION_KEYS } from '../constants.ts';
import type {
  ConnectionKey,
  ConnectionsData,
  ConnectionsForm,
} from '../types.ts';

export function connectionsChange(
  data: ConnectionsData,
  values: Partial<Record<ConnectionKey, string>>,
  cleared: ConnectionKey[],
): Pick<ConnectionsForm, 'set' | 'clear'> {
  const set: Partial<Record<ConnectionKey, string>> = {};
  const clear: ConnectionKey[] = [];
  for (const key of CONNECTION_KEYS) {
    const value = (values[key] ?? '').trim();
    if (data.secrets.includes(key)) {
      if (value !== '') set[key] = value;
      else if (cleared.includes(key)) clear.push(key);
      continue;
    }
    if (value === (data.values[key] ?? '')) continue;
    if (value !== '') set[key] = value;
    else if (data.stored.includes(key)) clear.push(key);
  }
  return { set, clear };
}
