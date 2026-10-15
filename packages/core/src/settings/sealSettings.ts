import { SETTINGS_SECRET_CONTEXT } from '../constants.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import type { SettingsValues } from '../types.ts';

export function sealSettings(values: SettingsValues, key: string): string {
  return encryptBound(JSON.stringify(values), key, SETTINGS_SECRET_CONTEXT);
}
