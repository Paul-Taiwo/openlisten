import 'server-only';

import {
  planSettingsChange,
  type Db,
  type SettingsChange,
} from '@openlisten/core';

import { serverConfig } from '../server/serverConfig.ts';
import { settingsChangeKind } from './settingsChangeKind.ts';

export async function settingsAskPassword(
  db: Db,
  workspaceId: string,
  change: Pick<SettingsChange, 'set' | 'clear'>,
): Promise<boolean> {
  const key = serverConfig().ENCRYPTION_KEY;
  if (key === undefined) return false;
  const plan = await planSettingsChange(
    db,
    process.env,
    key,
    workspaceId,
    change,
    false,
  );
  return (
    plan.status === 'ok' &&
    settingsChangeKind(plan.transition, change) !== 'routine'
  );
}
