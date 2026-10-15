import { and, asc, eq, inArray } from 'drizzle-orm';

import { projects, sources } from '../db/schema.ts';
import type { DbTransaction } from '../types.ts';

export async function stopXSources(
  tx: DbTransaction,
  workspaceId: string,
): Promise<void> {
  const running = and(
    eq(sources.type, 'x'),
    eq(sources.enabled, true),
    inArray(
      sources.projectId,
      tx
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId)),
    ),
  );
  const owners = await tx
    .selectDistinct({ id: sources.projectId })
    .from(sources)
    .where(running);
  if (owners.length === 0) return;
  await tx
    .select({ id: projects.id })
    .from(projects)
    .where(
      inArray(
        projects.id,
        owners.map((owner) => owner.id),
      ),
    )
    .orderBy(asc(projects.id))
    .for('update');
  await tx.update(sources).set({ enabled: false }).where(running);
}
