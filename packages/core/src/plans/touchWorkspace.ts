import { sql } from 'drizzle-orm';

import { WORKSPACE_ACTIVITY_MS } from '../constants.ts';
import { workspaces } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function touchWorkspace(
  db: Db,
  workspaceId: string,
  now: Date,
): Promise<boolean> {
  const stale = new Date(now.getTime() - WORKSPACE_ACTIVITY_MS).toISOString();
  const rows = await db.execute<{ was: string | null }>(
    sql`with prev as (select id, paused_at as was from ${workspaces} where id = ${workspaceId} and (last_active_at < ${stale}::timestamptz or paused_at is not null) for update) update ${workspaces} set last_active_at = ${now.toISOString()}::timestamptz, paused_at = null from prev where ${workspaces.id} = prev.id returning prev.was`,
  );
  return rows.some((row) => row.was !== null);
}
