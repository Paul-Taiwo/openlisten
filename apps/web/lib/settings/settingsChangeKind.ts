import {
  SECRET_SETTINGS_KEYS,
  type SettingsChange,
  type SettingsTransition,
} from '@openlisten/core';

import { CAP_DEFAULT_KEYS, SENSITIVE_SETTINGS_KEYS } from '../constants.ts';

export function settingsChangeKind(
  { before, after, changed }: SettingsTransition,
  { set, clear }: Pick<SettingsChange, 'set' | 'clear'>,
): 'routine' | 'sensitive' | 'raise' {
  const raises = CAP_DEFAULT_KEYS.some((key) =>
    before === null
      ? key in set || clear.includes(key)
      : after[key] > before[key],
  );
  if (raises) return 'raise';
  const sensitive =
    SECRET_SETTINGS_KEYS.some(
      (key) => (set[key] ?? '') !== '' || clear.includes(key),
    ) ||
    changed.some((key) => SENSITIVE_SETTINGS_KEYS.some((name) => name === key));
  return sensitive ? 'sensitive' : 'routine';
}
