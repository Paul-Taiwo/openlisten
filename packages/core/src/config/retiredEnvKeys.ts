import { RETIRED_SETTINGS_KEYS } from '../constants.ts';
import type { EnvSource } from '../types.ts';

export function retiredEnvKeys(env: EnvSource): string[] {
  return RETIRED_SETTINGS_KEYS.filter((key) => env[key] !== undefined);
}
