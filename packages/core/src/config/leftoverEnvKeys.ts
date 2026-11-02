import {
  ADMIN_CONFIG_KEYS,
  PRICE_CONFIG_KEYS,
  WORKSPACE_CONFIG_KEYS,
} from '../constants.ts';
import type { EnvSource } from '../types.ts';

export function leftoverEnvKeys(env: EnvSource): string[] {
  return [
    ...ADMIN_CONFIG_KEYS,
    ...PRICE_CONFIG_KEYS,
    ...WORKSPACE_CONFIG_KEYS,
  ].filter((key) => env[key] !== undefined);
}
