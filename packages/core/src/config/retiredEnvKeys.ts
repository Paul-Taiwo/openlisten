import { RETIRED_ENV_KEYS } from '../constants.ts';
import type { EnvSource } from '../types.ts';

export function retiredEnvKeys(env: EnvSource): string[] {
  return RETIRED_ENV_KEYS.filter((key) => env[key] !== undefined);
}
