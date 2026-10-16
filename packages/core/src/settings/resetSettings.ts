import { sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { workspaceSettings } from '../db/schema.ts';
import type { Db, DbTransaction } from '../types.ts';
import { lockSettings } from './lockSettings.ts';
import { sealSettings } from './sealSettings.ts';
import { settingsRevision } from './settingsRevision.ts';
import { stopXSources } from './stopXSources.ts';

export async function resetSettings(
  db: Db,
  env: NodeJS.ProcessEnv,
  workspaceId: string,
  now: Date,
  revision: number,
  authorize: (tx: DbTransaction) => Promise<boolean>,
): Promise<'ok' | 'no-key' | 'conflict' | 'forbidden'> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  const value = sealSettings({}, key, workspaceId);
  return db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    if (!(await authorize(tx))) return 'forbidden';
    if ((await settingsRevision(tx, workspaceId)) !== revision)
      return 'conflict';
    await tx
      .insert(workspaceSettings)
      .values({ workspaceId, value, options: {}, revision: 1, updatedAt: now })
      .onConflictDoUpdate({
        target: workspaceSettings.workspaceId,
        set: {
          value,
          options: {},
          revision: sql`${workspaceSettings.revision} + 1`,
          updatedAt: now,
          legacyContext: null,
        },
      });
    await stopXSources(tx, workspaceId);
    return 'ok';
  });
}
