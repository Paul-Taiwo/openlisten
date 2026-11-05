import { and, eq, isNull } from 'drizzle-orm';

import {
  projects,
  routes,
  workspaceSettings,
  workspaces,
} from '../db/schema.ts';
import type {
  Db,
  DbTransaction,
  RouteValidator,
  WorkspaceState,
} from '../types.ts';
import { openSettings } from './openSettings.ts';
import { unreadableRoutes } from './unreadableRoutes.ts';

export async function workspaceState(
  db: Db | DbTransaction,
  key: string | undefined,
  workspaceId: string,
  validRoute: RouteValidator,
): Promise<WorkspaceState> {
  const [[workspace], [stored], saved] = await Promise.all([
    db
      .select({ status: workspaces.status })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId)),
    db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId)),
    db
      .select({ id: routes.id })
      .from(routes)
      .innerJoin(projects, eq(projects.id, routes.projectId))
      .where(
        and(eq(projects.workspaceId, workspaceId), isNull(projects.deletedAt)),
      ),
  ]);
  if (workspace === undefined) return 'missing';
  if (workspace.status !== 'active') return 'suspended';
  if (key === undefined)
    return stored === undefined && saved.length === 0 ? 'ready' : 'locked';
  if (
    stored !== undefined &&
    (stored.legacyContext !== null ||
      openSettings(stored.value, key, workspaceId) === null)
  )
    return 'settings-unreadable';
  const unreadable = await unreadableRoutes(db, key, workspaceId, validRoute);
  return unreadable.length > 0 ? 'routes-unreadable' : 'ready';
}
