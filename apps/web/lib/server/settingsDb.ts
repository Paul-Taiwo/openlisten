import 'server-only';

import { rebindWorkspace, schema, workspaceState } from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';
import { eq } from 'drizzle-orm';

import { projectIdSchema } from '../schemas.ts';
import type { SettingsScope } from '../types.ts';
import { serverConfig } from './serverConfig.ts';
import { serverDb } from './serverDb.ts';
import { serverLogger } from './serverLogger.ts';

export async function settingsDb(
  projectId: string,
): Promise<SettingsScope | null> {
  const id = projectIdSchema.safeParse(projectId);
  if (!id.success) return null;
  const db = serverDb();
  const [project] = await db
    .select({ workspaceId: schema.projects.workspaceId })
    .from(schema.projects)
    .where(eq(schema.projects.id, id.data));
  if (project === undefined) return null;
  const { workspaceId } = project;
  globalThis.openlistenClients ??= {};
  const rebinds = (globalThis.openlistenClients.rebinds ??= new Map<
    string,
    Promise<void>
  >());
  const pending =
    rebinds.get(workspaceId) ??
    rebindWorkspace(db, process.env, workspaceId, validRouteOutput).then(
      (outcome) => {
        serverLogger().info({ workspaceId, outcome }, 'Stored secrets checked');
      },
      (error: unknown) => {
        rebinds.delete(workspaceId);
        throw error;
      },
    );
  rebinds.set(workspaceId, pending);
  await pending;
  return {
    db,
    workspaceId,
    state: await workspaceState(
      db,
      serverConfig().ENCRYPTION_KEY,
      workspaceId,
      validRouteOutput,
    ),
  };
}
