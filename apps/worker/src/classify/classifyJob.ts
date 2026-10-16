import { createBudgetGuard, schema, capRule } from '@openlisten/core';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { dispatchAlerts } from '../dispatch/dispatchAlerts.ts';
import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type {
  ClassifyContext,
  ClassifyDeps,
  ClassifyJob,
  ClassifyOutcome,
} from '../types.ts';
import { classifyWithJev } from './classifyWithJev.ts';
import { classifyWithLlm } from './classifyWithLlm.ts';
import { summarizeRelevant } from './summarizeRelevant.ts';

const { mentions, projects } = schema;

export async function classifyJob(
  deps: ClassifyDeps,
  jobId: string,
  job: ClassifyJob,
): Promise<ClassifyOutcome> {
  const { db, config } = deps;
  const { now } = deps;
  const rows = await db
    .select({
      id: mentions.id,
      text: mentions.text,
      sourceType: mentions.sourceType,
      contentHash: mentions.contentHash,
      classifiedAt: mentions.classifiedAt,
    })
    .from(mentions)
    .where(
      and(
        inArray(mentions.id, job.mentionIds),
        eq(mentions.projectId, job.projectId),
      ),
    );
  const pending = rows.filter((row) => row.classifiedAt === null);
  let classified = 0;
  let unclassified = 0;
  let failure: Error | null = null;

  if (pending.length > 0) {
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, job.projectId));
    if (!project) throw new Error(`Project ${job.projectId} is missing`);
    if (project.draft) return { classified: 0, unclassified: 0, alerted: 0 };
    const context: ClassifyContext = {
      deps,
      jobId,
      project,
      now,
      hashOf: new Map(pending.map((row) => [row.id, row.contentHash])),
      budget: createBudgetGuard({
        db,
        redis: deps.redis,
        logger: deps.logger,
        projectId: project.id,
        provider: 'llm',
        cap: capRule('llm', config, deps.limits),
        warningPercent: config.BUDGET_WARNING_PERCENT,
        now,
      }),
    };

    if (deps.jev !== null) {
      const outcome = await classifyWithJev(context, deps.jev, pending);
      classified = outcome.labels.size;
      ({ failure } = outcome);
      if (deps.llm !== null) {
        await summarizeRelevant(context, deps.llm, pending, outcome.labels);
      }
    } else if (deps.llm !== null) {
      const { llm } = deps;
      const batch = await classifyWithLlm(context, llm, pending);
      classified = batch.labels.size;
      if (!batch.exhausted && pending.length > 1) {
        for (const row of pending.filter((item) =>
          batch.failed.includes(item.id),
        )) {
          const single = await classifyWithLlm(context, llm, [row]);
          classified += single.labels.size;
          if (single.exhausted) break;
        }
      }
    } else {
      throw new Error('Classification needs Jev or an LLM to be configured');
    }

    if (failure === null) {
      await db.transaction(async (tx) => {
        await lockContentHashes(tx, project.id, [...context.hashOf.values()]);
        const leftover = await tx
          .update(mentions)
          .set({ classifiedAt: now() })
          .where(
            and(
              inArray(
                mentions.id,
                pending.map((row) => row.id),
              ),
              isNull(mentions.classifiedAt),
            ),
          )
          .returning({ id: mentions.id });
        if (leftover.length > 0) {
          await tx
            .update(mentions)
            .set({ classifiedAt: now() })
            .where(
              and(
                inArray(
                  mentions.duplicateOf,
                  leftover.map((row) => row.id),
                ),
                isNull(mentions.classifiedAt),
              ),
            );
        }
        unclassified = leftover.length;
      });
    }
  }

  const alerted = await dispatchAlerts(db, deps.alertsQueue, config, now, [
    deps.workspaceId,
  ]);
  if (failure !== null) throw failure;
  return { classified, unclassified, alerted };
}
