import 'server-only';

import { effectiveConfig, type EffectiveConfig } from '@openlisten/core';

import { settingsDb } from './settingsDb.ts';

export async function runtimeConfig(): Promise<EffectiveConfig> {
  const db = await settingsDb();
  return effectiveConfig(db, process.env);
}
