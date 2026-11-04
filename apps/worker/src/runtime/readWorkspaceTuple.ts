import { SETTINGS_ROW_ID, schema, type Db } from '@openlisten/core';
import { eq, sql } from 'drizzle-orm';

import type { WorkspaceTuple } from '../types.ts';

const { adminSettings, projects, routes, workspaceSettings, workspaces } =
  schema;

export async function readWorkspaceTuple(
  db: Db,
  workspaceId: string,
): Promise<WorkspaceTuple | null> {
  const [row] = await db
    .select({
      status: workspaces.status,
      plan: workspaces.plan,
      paused: sql<boolean>`${workspaces.pausedAt} is not null`,
      networkRevision: workspaces.networkPolicyRevision,
      settings: sql<string>`md5(concat_ws('|', ${workspaceSettings.revision}, ${workspaceSettings.value}, ${workspaceSettings.options}, ${workspaceSettings.legacyContext}))`,
      adminSettings: sql<string>`coalesce((select md5(concat_ws('|', ${adminSettings.revision}, ${adminSettings.value}, ${adminSettings.secrets})) from ${adminSettings} where ${adminSettings.id} = ${SETTINGS_ROW_ID}), '')`,
      routes: sql<string>`(select md5(coalesce(string_agg(${routes.id}::text || ${routes.outputConfig}, ',' order by ${routes.id}), '')) from ${routes} inner join ${projects} on ${projects.id} = ${routes.projectId} where ${projects.workspaceId} = ${workspaces.id})`,
    })
    .from(workspaces)
    .leftJoin(
      workspaceSettings,
      eq(workspaceSettings.workspaceId, workspaces.id),
    )
    .where(eq(workspaces.id, workspaceId));
  return row ?? null;
}
