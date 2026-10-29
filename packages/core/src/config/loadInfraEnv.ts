import { resolve } from 'node:path';

import type { InfraEnvResult } from '../types.ts';
import { bootstrapConfigEnv } from './bootstrapConfigEnv.ts';
import { loadBootstrapConfigFile } from './loadBootstrapConfigFile.ts';

export async function loadInfraEnv(
  path: string,
  env: NodeJS.ProcessEnv,
): Promise<InfraEnvResult> {
  const loaded = await loadBootstrapConfigFile(
    resolve(env.INIT_CWD ?? process.cwd(), path),
    env,
  );
  if (loaded.status === 'unreadable')
    return {
      status: 'refused',
      reason: `The env file could not be read (${loaded.code})`,
    };
  if (loaded.status === 'invalid')
    return { status: 'refused', reason: loaded.problems };
  for (const [key, value] of Object.entries(bootstrapConfigEnv(loaded.config)))
    if (value !== undefined && env[key] === undefined) env[key] = value;
  return loaded;
}
