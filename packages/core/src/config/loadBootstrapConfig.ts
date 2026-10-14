import { SETTINGS_KEYS } from '../constants.ts';
import type { Config } from '../types.ts';
import { loadConfig } from './loadConfig.ts';

export function loadBootstrapConfig(
  env: NodeJS.ProcessEnv = process.env,
): Config {
  return loadConfig({
    ...env,
    ...Object.fromEntries(SETTINGS_KEYS.map((key) => [key, undefined])),
  });
}
