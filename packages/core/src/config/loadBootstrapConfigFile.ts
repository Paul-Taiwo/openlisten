import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';

import {
  INFRA_CONFIG_KEYS,
  MISSING_FILE_CODE,
  UNKNOWN_ERROR_CODE,
} from '../constants.ts';
import { errorCodeSchema } from '../schemas.ts';
import type { BootstrapFileResult, EnvSource } from '../types.ts';
import { loadBootstrapConfig } from './loadBootstrapConfig.ts';
import { retiredEnvKeys } from './retiredEnvKeys.ts';

export async function loadBootstrapConfigFile(
  path: string,
  env: EnvSource,
): Promise<BootstrapFileResult> {
  let file: EnvSource;
  try {
    file = parseEnv(await readFile(path, 'utf8'));
  } catch (error) {
    const code =
      errorCodeSchema.safeParse(error).data?.code ?? UNKNOWN_ERROR_CODE;
    if (code !== MISSING_FILE_CODE) return { status: 'unreadable', code };
    file = {};
  }
  const merged = Object.fromEntries(
    INFRA_CONFIG_KEYS.map((key) => [key, env[key] ?? file[key]]),
  );
  try {
    return {
      status: 'ok',
      config: loadBootstrapConfig(merged),
      retiredKeys: retiredEnvKeys({ ...file, ...env }),
    };
  } catch (error) {
    return {
      status: 'invalid',
      problems: error instanceof Error ? error.message : UNKNOWN_ERROR_CODE,
    };
  }
}
