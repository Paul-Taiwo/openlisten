import 'server-only';

import { SECRET_SETTINGS_KEYS, type SettingsKey } from '@openlisten/core';

export function isSecret(key: SettingsKey): boolean {
  return SECRET_SETTINGS_KEYS.some((secret) => secret === key);
}
