import 'server-only';

import {
  effectiveConfig,
  lockSettings,
  shareInstanceSettings,
} from '@openlisten/core';

import type { DbTransaction, ReadyConfig } from '../types.ts';

export async function lockCapSettings(
  tx: DbTransaction,
  workspaceId: string,
): Promise<ReadyConfig | null> {
  await shareInstanceSettings(tx);
  await lockSettings(tx, workspaceId);
  const effective = await effectiveConfig(tx, process.env, workspaceId);
  return effective.status === 'ok'
    ? { config: effective.config, limits: effective.limits }
    : null;
}
