import 'server-only';

import { effectiveConfig, type EffectiveConfig } from '@openlisten/core';

import { serverDb } from './serverDb.ts';

export async function runtimeConfig(): Promise<EffectiveConfig> {
  return effectiveConfig(serverDb(), process.env);
}
