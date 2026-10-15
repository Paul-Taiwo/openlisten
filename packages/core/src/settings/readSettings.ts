import { eq } from 'drizzle-orm';

import { workspaceSettings } from '../db/schema.ts';
import type { Db, DbTransaction, StoredSettings } from '../types.ts';
import { openSettings } from './openSettings.ts';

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
  const values = openSettings(row.value, key, workspaceId);
  if (values === null) return { status: 'unreadable', revision: row.revision };
  return { status: 'ok', values, revision: row.revision };
}
