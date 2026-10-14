import { decryptSecret } from '../crypto/decryptSecret.ts';
import { settingsValuesSchema } from '../schemas.ts';
import type { SettingsValues } from '../types.ts';

export function decodeSettings(
  value: string,
  key: string,
): SettingsValues | null {
  try {
    const parsed = settingsValuesSchema.safeParse(
      JSON.parse(decryptSecret(value, key)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
