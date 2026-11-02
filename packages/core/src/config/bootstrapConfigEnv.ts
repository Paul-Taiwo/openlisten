import { INFRA_CONFIG_KEYS } from '../constants.ts';
import type { EnvSource, InfraConfig } from '../types.ts';

export function bootstrapConfigEnv(config: InfraConfig): EnvSource {
  return Object.fromEntries(
    INFRA_CONFIG_KEYS.map((key) => {
      const value = config[key];
      return [key, value === undefined ? undefined : String(value)];
    }),
  );
}
