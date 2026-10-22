import { randomUUID } from 'node:crypto';

import { DESTINATION_CREDENTIALS_PURPOSE } from '../constants.ts';
import { destinationCredentialsContext } from '../crypto/destinationCredentialsContext.ts';
import { destinationDetailsContext } from '../crypto/destinationDetailsContext.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { routeContext } from '../crypto/routeContext.ts';
import { destinationConnections, routes } from '../db/schema.ts';
import type { Db } from '../types.ts';

export async function seedLinearRoute(
  db: Db,
  key: string,
  seed: {
    workspaceId: string;
    projectId: string;
    applicationId: string;
    accessExpiresAt: Date;
  },
): Promise<{ routeId: string; connectionId: string }> {
  const connectionId = randomUUID();
  const routeId = randomUUID();
  await db.insert(destinationConnections).values({
    id: connectionId,
    projectId: seed.projectId,
    provider: 'linear',
    applicationId: seed.applicationId,
    details: encryptBound(
      JSON.stringify({
        version: 1,
        provider: 'linear',
        organizationId: 'org-1',
        organizationName: 'Northwind',
        teamId: 'team-1',
        teamName: 'Payments',
      }),
      key,
      destinationDetailsContext(
        seed.workspaceId,
        seed.projectId,
        'linear',
        connectionId,
      ),
    ),
    credentials: encryptBound(
      JSON.stringify({
        version: 1,
        accessToken: 'invented-access',
        refreshToken: 'invented-refresh',
        scopes: ['read', 'issues:create'],
      }),
      key,
      destinationCredentialsContext(
        DESTINATION_CREDENTIALS_PURPOSE,
        seed.workspaceId,
        seed.projectId,
        connectionId,
        1,
      ),
    ),
    accessExpiresAt: seed.accessExpiresAt,
  });
  await db.insert(routes).values({
    id: routeId,
    projectId: seed.projectId,
    match: {},
    outputType: 'linear',
    outputConfig: encryptBound(
      JSON.stringify({ kind: 'linear', teamId: 'team-1', connectionId }),
      key,
      routeContext(seed.workspaceId, routeId),
    ),
    connectionId,
  });
  return { routeId, connectionId };
}
