import { SETTINGS_SECRET_CONTEXT } from '../constants.ts';
import { decryptBound } from '../crypto/decryptBound.ts';
import { settingsValuesSchema } from '../schemas.ts';
import type { SettingsValues } from '../types.ts';

export function openSettings(
  value: string,
  key: string,
): SettingsValues | null {
  try {
    const parsed = settingsValuesSchema.safeParse(
      JSON.parse(decryptBound(value, key, SETTINGS_SECRET_CONTEXT)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
