import 'server-only';

import { UNREADABLE_SETTINGS } from '@openlisten/core';

export function settingsRepairable(problems: readonly string[]): boolean {
  return problems.length > 0 && !problems.includes(UNREADABLE_SETTINGS);
}
