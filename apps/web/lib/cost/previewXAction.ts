'use server';

import {
  BudgetExceededError,
  createBudgetGuard,
  projectCap,
  schema,
  capRule,
  refusalOutcome,
  workspaceFetch,
} from '@openlisten/core';
import { createXAdapter, type XCostPreview } from '@openlisten/sources';
import { and, eq } from 'drizzle-orm';

import { actionScope } from '../auth/actionScope.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import {
  PREVIEWS_KEY,
  PREVIEWS_MAX,
  PREVIEWS_WINDOW_SECONDS,
  PAID_PROJECT_CAPABILITIES,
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
import { rememberPreview } from './rememberPreview.ts';
import { xPreviewInput } from './xPreviewInput.ts';

const { projects } = schema;

export async function previewXAction(
  projectId: string,
  consent: boolean,
  change: ProjectChange | null,
): Promise<PreviewOutcome> {
  const context = await actionScope(PAID_PROJECT_CAPABILITIES, { projectId });
  if (context === null) return { status: 'invalid' };
  const id = projectIdSchema.safeParse(projectId);
  const proposal = projectChangeSchema.nullable().safeParse(change);
  if (
    !id.success ||
    !proposal.success ||
    !previewConsentSchema.safeParse(consent).success
  )
    return { status: 'invalid' };
  const effective = await runtimeConfig(context);
  if (effective.status !== 'ok') return { status: 'failed' };
  const { config, limits } = effective;
  const [saved] = await serverDb()
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.workspaceId, context.workspaceId),
        eq(projects.id, id.data),
      ),
    );
  if (saved === undefined) return { status: 'invalid' };
  const project =
    proposal.data === null ? saved : proposedProject(saved, proposal.data);
  if (project.keywords.length === 0) return { status: 'invalid' };
  const input = await xPreviewInput(
    serverDb(),
    { config, limits },
    await serverPacks(),
    project,
  );
  if (input === null) return { status: 'no-x' };
  if (
    !(await reserveRateLimit(
      `${PREVIEWS_KEY}:${project.id}`,
      PREVIEWS_MAX,
      PREVIEWS_WINDOW_SECONDS,
    ))
  )
    return { status: 'busy' };
  const now = () => new Date();
  let preview: XCostPreview;
  let capUsd: number;
  try {
    preview = await createXAdapter({
      cache: serverRedis(),
      now,
      fetch: workspaceFetch(serverDb(), context.workspaceId, 'credentialed'),
    }).preview({
      ...input,
      budget: createBudgetGuard({
        logger: serverLogger(),
        db: serverDb(),
        redis: serverRedis(),
        projectId: project.id,
        provider: 'x',
        cap: capRule('x', config, limits),
        warningPercent: config.BUDGET_WARNING_PERCENT,
        now,
      }),
    });
    capUsd = await projectCap(
      serverDb(),
      project.id,
      'x',
      capRule('x', config, limits),
    );
  } catch (error) {
    serverLogger().warn(
      { err: error, projectId: project.id },
      'X cost preview did not run',
    );
    if (error instanceof BudgetExceededError) return { status: 'budget' };
    return { status: refusalOutcome(error) ?? 'failed' };
  }
  if (!(await recheckScope(serverDb(), context))) return { status: 'invalid' };
  if (proposal.data === null && saved.draft)
    await rememberPreview(project.id, input, preview, config, now()).catch(
      (error: unknown) => {
        serverLogger().warn(
          { err: error, projectId: project.id },
          'X cost preview was not remembered for the Ready step',
        );
      },
    );
  return {
    status: 'ok',
    estimatedMonthlyCostUsd: preview.estimatedMonthlyCostUsd,
    sampledPosts: preview.sampledPosts,
    lowerBound: preview.lowerBound,
    capUsd,
  };
}
