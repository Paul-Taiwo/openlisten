'use server';

import {
  BudgetExceededError,
  createBudgetGuard,
  projectCap,
  projectPacks,
  schema,
} from '@openlisten/core';
import { createXAdapter, xConfigFromEnv } from '@openlisten/sources';
import { and, eq } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { envCap } from '../budget/envCap.ts';
import {
  PREVIEWS_KEY,
  PREVIEWS_MAX,
  PREVIEWS_WINDOW_SECONDS,
} from '../constants.ts';
import {
  previewConsentSchema,
  projectChangeSchema,
  projectIdSchema,
} from '../schemas.ts';
import { reserveRateLimit } from '../server/reserveRateLimit.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverLogger } from '../server/serverLogger.ts';
import { serverPacks } from '../server/serverPacks.ts';
import { serverRedis } from '../server/serverRedis.ts';
import { proposedProject } from '../settings/proposedProject.ts';
import type { PreviewOutcome, ProjectChange } from '../types.ts';

const { projects, sources } = schema;

export async function previewXAction(
  projectId: string,
  consent: boolean,
  change: ProjectChange | null,
): Promise<PreviewOutcome> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const proposal = projectChangeSchema.nullable().safeParse(change);
  if (
    !id.success ||
    !proposal.success ||
    !previewConsentSchema.safeParse(consent).success
  )
    return { status: 'invalid' };
  const effective = await runtimeConfig();
  if (effective.status === 'unreadable') return { status: 'failed' };
  const { config } = effective;
  const [saved] = await serverDb()
    .select()
    .from(projects)
    .where(eq(projects.id, id.data));
  if (saved === undefined) return { status: 'invalid' };
  const project =
    proposal.data === null ? saved : proposedProject(saved, proposal.data);
  if (project.keywords.length === 0) return { status: 'invalid' };
  const [xSource] = await serverDb()
    .select({ id: sources.id })
    .from(sources)
    .where(and(eq(sources.projectId, project.id), eq(sources.type, 'x')));
  if (xSource === undefined) return { status: 'no-x' };
  const xConfig = xConfigFromEnv(config, {
    projectId: project.id,
    ownHandle: project.xHandle ?? undefined,
  });
  if (xConfig === null) return { status: 'no-x' };
  if (
    !(await reserveRateLimit(
      `${PREVIEWS_KEY}:${project.id}`,
      PREVIEWS_MAX,
      PREVIEWS_WINDOW_SECONDS,
    ))
  )
    return { status: 'busy' };
  const now = () => new Date();
  try {
    const preview = await createXAdapter({ cache: serverRedis(), now }).preview(
      {
        config: xConfig,
        cursor: null,
        keywords: project.keywords,
        negativeKeywords: project.negativeKeywords,
        packs: projectPacks(await serverPacks(), project),
        budget: createBudgetGuard({
          logger: serverLogger(),
          db: serverDb(),
          redis: serverRedis(),
          projectId: project.id,
          provider: 'x',
          capUsd: envCap('x', config),
          warningPercent: config.BUDGET_WARNING_PERCENT,
          now,
        }),
      },
    );
    return {
      status: 'ok',
      estimatedMonthlyCostUsd: preview.estimatedMonthlyCostUsd,
      sampledPosts: preview.sampledPosts,
      lowerBound: preview.lowerBound,
      capUsd: await projectCap(
        serverDb(),
        project.id,
        'x',
        envCap('x', config),
      ),
    };
  } catch (error) {
    serverLogger().warn(
      { err: error, projectId: project.id },
      'X cost preview did not run',
    );
    return {
      status: error instanceof BudgetExceededError ? 'budget' : 'failed',
    };
  }
}
