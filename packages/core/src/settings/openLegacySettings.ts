import {
  BOUND_SECRET_VERSION,
  ENCRYPTED_SECRET_VERSION,
  LEGACY_SETTINGS_CONTEXT,
} from '../constants.ts';
import { decryptBound } from '../crypto/decryptBound.ts';
import { decryptSecret } from '../crypto/decryptSecret.ts';
import { settingsValuesSchema } from '../schemas.ts';
import type { SettingsValues } from '../types.ts';

export function openLegacySettings(
  value: string,
  key: string,
): SettingsValues | null {
  try {
    const version = value.split('.')[0];
    const plaintext =
      version === ENCRYPTED_SECRET_VERSION
        ? decryptSecret(value, key)
        : version === BOUND_SECRET_VERSION
          ? decryptBound(value, key, LEGACY_SETTINGS_CONTEXT)
          : null;
    if (plaintext === null) return null;
    const parsed = settingsValuesSchema.safeParse(JSON.parse(plaintext));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
