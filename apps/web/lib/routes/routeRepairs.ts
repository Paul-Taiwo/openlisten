import 'server-only';

import { schema, unreadableRoutes } from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';
import { and, inArray, isNull } from 'drizzle-orm';

import { serverConfig } from '../server/serverConfig.ts';
import { settingsUrl } from '../settings/settingsUrl.ts';
import { setupUrl } from '../setup/setupUrl.ts';
import type { RouteRepair, SettingsScope } from '../types.ts';

const { projects } = schema;

export async function routeRepairs(
  scope: SettingsScope,
): Promise<RouteRepair[]> {
  const key = serverConfig().ENCRYPTION_KEY;
  if (scope.state !== 'routes-unreadable' || key === undefined) return [];
  const broken = await unreadableRoutes(
    scope.db,
    key,
    scope.workspaceId,
    validRouteOutput,
  );
  const owners = await scope.db
    .select({ id: projects.id, name: projects.name, draft: projects.draft })
    .from(projects)
    .where(
      and(
        inArray(
          projects.id,
          broken.map((route) => route.projectId),
        ),
        isNull(projects.deletedAt),
      ),
    );
  return owners.map((project) => ({
    name: project.name,
    url: project.draft
      ? setupUrl(project.id, 'routes')
      : settingsUrl(project.id, 'routes'),
  }));
}
