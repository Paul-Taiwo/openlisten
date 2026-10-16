import { INFRA_CONFIG_KEYS } from '../constants.ts';
import type { EnvSource } from '../types.ts';

export function infraEnv(env: EnvSource): EnvSource {
  return Object.fromEntries(INFRA_CONFIG_KEYS.map((key) => [key, env[key]]));
}
