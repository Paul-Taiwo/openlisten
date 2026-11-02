import { eq } from 'drizzle-orm';

import { workspaceSettings } from '../db/schema.ts';
import { workspaceOptionsSchema } from '../schemas.ts';
import type { Db, DbTransaction, StoredSettings } from '../types.ts';
import { openSecrets } from './openSecrets.ts';

export async function readSettings(
  db: Db | DbTransaction,
  key: string | undefined,
  workspaceId: string,
): Promise<StoredSettings> {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  if (row === undefined) return { status: 'none', revision: 0 };
  if (key === undefined || row.legacyContext !== null)
    return { status: 'unreadable', revision: row.revision };
  const secrets = openSecrets(row.value, key, workspaceId);
  const options = workspaceOptionsSchema.safeParse(row.options);
  if (secrets === null || !options.success)
    return { status: 'unreadable', revision: row.revision };
  return {
    status: 'ok',
    secrets,
    options: options.data,
    revision: row.revision,
  };
}
