import { schema, type Db, type HeldReason } from '@openlisten/core';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';

import { PROJECT_FAMILY_KINDS } from '../constants.ts';
import { alertsFamily } from '../dispatch/alertsFamily.ts';
import { classifyFamily } from '../dispatch/classifyFamily.ts';
import { lockDispatch } from '../locks/lockDispatch.ts';
import { lockProjectJobs } from '../locks/lockProjectJobs.ts';
import type { RedriveOutcome, RedriveRequest } from '../types.ts';

const { batchExecutions, mentions, projectJobHeads, projectJobRuns, projects } =
  schema;

export async function redriveWork(
  db: Db,
  request: RedriveRequest,
  now: Date,
): Promise<RedriveOutcome> {
  const { workspaceId, family, projectId, acceptUncertain } = request;
  const scoped = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, workspaceId),
        projectId === null ? undefined : eq(projects.id, projectId),
      ),
    );
  if (scoped.length === 0) return { status: 'mismatch' };
  const ids = scoped.map(({ id }) => id);
  const reasons: HeldReason[] = acceptUncertain
    ? ['quarantined', 'uncertain']
    : ['quarantined'];

  if (family === 'classify' || family === 'alerts') {
    const batch = family === 'classify' ? classifyFamily : alertsFamily;
    const heldReason =
      family === 'classify'
        ? mentions.classifyHeldReason
        : mentions.alertsHeldReason;
    const rows = await db.transaction(async (tx) => {
      await lockDispatch(tx, family, workspaceId);
      const held = and(
        inArray(mentions.projectId, ids),
        isNotNull(batch.heldAt),
        inArray(heldReason, reasons),
        sql`not exists (select 1 from ${batchExecutions} where ${batchExecutions.family} = ${family} and ${batchExecutions.batchId} = ${batch.batchId} and ${batchExecutions.state} = 'running')`,
      );
      const batches = await tx
        .selectDistinct({ batchId: batch.batchId })
        .from(mentions)
        .where(held);
      const cleared = await tx
        .update(mentions)
        .set({
          ...batch.release(),
          ...(family === 'classify'
            ? {
                classifyHeldAt: null,
                classifyHeldReason: null,
                classifyFailures: 0,
                classifyFailedBatch: null,
              }
            : {
                alertsHeldAt: null,
                alertsHeldReason: null,
                alertsFailures: 0,
                alertsFailedBatch: null,
              }),
        })
        .where(held)
        .returning({ id: mentions.id });
      const settledIds = batches.flatMap(({ batchId }) =>
        batchId === null ? [] : [batchId],
      );
      if (settledIds.length > 0)
        await tx
          .update(batchExecutions)
          .set({ state: 'finished', updatedAt: now })
          .where(
            and(
              eq(batchExecutions.family, family),
              inArray(batchExecutions.batchId, settledIds),
              eq(batchExecutions.state, 'uncertain'),
            ),
          );
      return cleared.length;
    });
    return { status: 'done', rows, identities: 0 };
  }

  const kinds = [...PROJECT_FAMILY_KINDS[family]];
  const identities = await db.transaction(async (tx) => {
    await lockProjectJobs(tx, family, workspaceId);
    const heads = await tx
      .update(projectJobHeads)
      .set({ blockedAt: null, blockedReason: null, failures: 0 })
      .where(
        and(
          inArray(projectJobHeads.projectId, ids),
          inArray(projectJobHeads.kind, kinds),
          inArray(projectJobHeads.blockedReason, reasons),
        ),
      )
      .returning({
        projectId: projectJobHeads.projectId,
        kind: projectJobHeads.kind,
      });
    for (const head of heads)
      await tx
        .update(projectJobRuns)
        .set({ disposition: 'released', updatedAt: now })
        .where(
          and(
            eq(projectJobRuns.projectId, head.projectId),
            eq(projectJobRuns.kind, head.kind),
            inArray(
              projectJobRuns.state,
              acceptUncertain
                ? ['uncertain', 'failed_provider']
                : ['failed_provider'],
            ),
          ),
        );
    return heads.length;
  });
  return { status: 'done', rows: 0, identities };
}
