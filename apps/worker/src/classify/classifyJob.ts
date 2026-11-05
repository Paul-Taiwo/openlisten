import {
  capRule,
  createBudgetGuard,
  schema,
  stoppedWork,
} from '@openlisten/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import {
  BOOKKEEPING_FAILED_LOG,
  CLASSIFY_STOPPED_LOG,
  CLASSIFY_TEXT_CHARS,
  UNCERTAIN_EXECUTION_LOG,
} from '../constants.ts';
import { classifyFamily } from '../dispatch/classifyFamily.ts';
import { dispatchAlerts } from '../dispatch/dispatchAlerts.ts';
import { claimBatch } from '../execution/claimBatch.ts';
import { finishBatch } from '../execution/finishBatch.ts';
import { ProviderOutcomeError } from '../execution/providerOutcomeError.ts';
import { lockContentHashes } from '../locks/lockContentHashes.ts';
import type {
  ClassifyContext,
  ClassifyDeps,
  ClassifyJob,
  ClassifyOutcome,
  JobAttempt,
  Transaction,
} from '../types.ts';
import { classifyWithJev } from './classifyWithJev.ts';
import { classifyWithLlm } from './classifyWithLlm.ts';
import { stampClassified } from './stampClassified.ts';
import { summarizeRelevant } from './summarizeRelevant.ts';

const { mentions, projects } = schema;

export async function classifyJob(
  deps: ClassifyDeps,
  jobId: string,
  job: ClassifyJob,
  attempt: JobAttempt,
): Promise<ClassifyOutcome | { status: 'stale' | 'blocked' }> {
  const { db, config } = deps;
  const { now } = deps;
  const claimed = await claimBatch(db, {
    family: classifyFamily,
    batchId: jobId,
    projectId: job.projectId,
    mentionIds: job.mentionIds,
    workspaceId: deps.workspaceId,
    token: attempt.token,
    now: now(),
  });
  if (claimed.status !== 'claimed') return { status: claimed.status };
  const { claim, owned } = claimed;
  const unfinished = and(
    inArray(mentions.id, owned),
    eq(mentions.classifyBatchId, jobId),
    isNull(mentions.classifiedAt),
  );
  const finish = (
    end: 'finished' | 'uncertain',
    writes: (tx: Transaction) => Promise<void>,
  ) => finishBatch(db, claim, deps.workspaceId, end, writes, now());
  const release = (tx: Transaction) =>
    tx.update(mentions).set(classifyFamily.release()).where(unfinished);

  let providerStage = false;
  try {
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, job.projectId));
    if (!project) throw new Error(`Project ${job.projectId} is missing`);
    if (project.draft || project.sample || project.deletedAt !== null) {
      await finish('finished', async (tx) => {
        await release(tx);
      });
      return { classified: 0, unclassified: 0, alerted: 0, stopped: false };
    }
    const pending = await db
      .select({
        id: mentions.id,
        text: sql<string>`left(${mentions.text}, ${CLASSIFY_TEXT_CHARS})`,
        sourceType: mentions.sourceType,
        contentHash: mentions.contentHash,
      })
      .from(mentions)
      .where(unfinished);
    const context: ClassifyContext = {
      deps,
      jobId,
      claim,
      project,
      now,
      hashOf: new Map(pending.map((row) => [row.id, row.contentHash])),
      budget: createBudgetGuard({
        db,
        logger: deps.logger,
        projectId: project.id,
        provider: 'llm',
        cap: capRule('llm', config, deps.limits),
        warningPercent: config.BUDGET_WARNING_PERCENT,
        now,
      }),
    };

    let classified = 0;
    let stopped = false;
    let failure: ProviderOutcomeError | null = null;
    providerStage = true;
    if (deps.jev !== null) {
      const outcome = await classifyWithJev(context, deps.jev, pending);
      classified = outcome.labels.size;
      ({ failure, stopped } = outcome);
      if (deps.llm !== null) {
        await summarizeRelevant(
          context,
          deps.llm,
          pending,
          outcome.labels,
        ).catch((error: unknown) => {
          if (!stoppedWork(error)) throw error;
          stopped = true;
          return 0;
        });
      }
      if (!stopped) await stampClassified(context, [...outcome.labels.keys()]);
    } else if (deps.llm !== null) {
      const { llm } = deps;
      const batch = await classifyWithLlm(context, llm, pending);
      classified = batch.labels.size;
      ({ stopped } = batch);
      if (!batch.exhausted && !stopped && pending.length > 1) {
        for (const row of pending.filter((item) =>
          batch.failed.includes(item.id),
        )) {
          const single = await classifyWithLlm(context, llm, [row]);
          classified += single.labels.size;
          ({ stopped } = single);
          if (single.exhausted || stopped) break;
        }
      }
    } else {
      throw new Error('Classification needs Jev or an LLM to be configured');
    }

    if (stopped) {
      await finish('finished', async (tx) => {
        await release(tx);
      });
      deps.logger.warn(
        { jobId, projectId: project.id, classified, failure },
        CLASSIFY_STOPPED_LOG,
      );
      return { classified, unclassified: 0, alerted: 0, stopped: true };
    }
    if (failure !== null) throw failure;

    let unclassified = 0;
    await finish('finished', async (tx) => {
      await lockContentHashes(tx, project.id, [...context.hashOf.values()]);
      const leftover = await tx
        .update(mentions)
        .set({ classifiedAt: now() })
        .where(unfinished)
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
              eq(mentions.projectId, project.id),
              isNull(mentions.classifiedAt),
            ),
          );
      }
      unclassified = leftover.length;
    });
    const alerted = await dispatchAlerts(db, deps.alertsQueue, config, now, [
      deps.workspaceId,
    ]);
    return { classified, unclassified, alerted, stopped: false };
  } catch (error) {
    const recorded = (outcome: Promise<boolean>) =>
      outcome.catch((bookkeeping: unknown) => {
        deps.logger.error({ err: bookkeeping, jobId }, BOOKKEEPING_FAILED_LOG);
        return false;
      });
    if (error instanceof ProviderOutcomeError) {
      await recorded(
        finish('finished', async (tx) => {
          if (!attempt.final || !error.attributable) return;
          await tx
            .update(mentions)
            .set(classifyFamily.failed(jobId))
            .where(
              and(
                unfinished,
                isNull(mentions.classifyHeldAt),
                sql`${mentions.classifyFailedBatch} is distinct from ${jobId}`,
              ),
            );
        }),
      );
    } else if (providerStage) {
      await recorded(
        finish('uncertain', async (tx) => {
          await tx
            .update(mentions)
            .set(classifyFamily.hold('uncertain', now()))
            .where(and(unfinished, isNull(mentions.classifyHeldAt)));
        }),
      );
      deps.logger.error({ err: error, jobId }, UNCERTAIN_EXECUTION_LOG);
    } else {
      await recorded(finish('finished', () => Promise.resolve()));
    }
    throw error;
  }
}
