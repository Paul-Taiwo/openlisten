import { SETTINGS_KEYS } from '../constants.ts';
import { configSchema } from '../schemas.ts';
import type { SettingsKey, SettingsValues } from '../types.ts';

export function invalidSettings(values: SettingsValues): SettingsKey[] {
  return SETTINGS_KEYS.filter(
    (key) =>
      values[key] !== undefined &&
      !configSchema.shape[key].safeParse(values[key]).success,
  );
}
