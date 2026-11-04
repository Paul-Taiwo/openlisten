import { schema, type Db } from '@openlisten/core';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Redis } from 'ioredis';

import { DISPATCH_WORKSPACES_PER_TICK } from '../constants.ts';
import { rotateWorkspaces } from '../dispatch/rotateWorkspaces.ts';

const { workspaces } = schema;

export async function recoveryTargets(
  db: Db,
  redis: Redis,
  prefix: string,
  served: Set<string>,
): Promise<string[]> {
  const paused = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(
      and(isNotNull(workspaces.pausedAt), eq(workspaces.status, 'active')),
    );
  const rotated = await rotateWorkspaces(
    redis,
    `${prefix}:recovery-paused-cursor`,
    paused.map((row) => row.id),
    DISPATCH_WORKSPACES_PER_TICK,
  );
  return [...new Set([...served, ...rotated])];
}
