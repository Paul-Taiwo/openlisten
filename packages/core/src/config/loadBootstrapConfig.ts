import { infraEnv } from './infraEnv.ts';
import type { EnvSource, InfraConfig } from '../types.ts';
import { loadConfig } from './loadConfig.ts';

export function loadBootstrapConfig(env: EnvSource = process.env): InfraConfig {
  return loadConfig(infraEnv(env));
}
