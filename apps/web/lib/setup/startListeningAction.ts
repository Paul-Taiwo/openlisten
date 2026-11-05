'use server';

import {
  effectiveConfig,
  lockSettings,
  projectPacks,
  schema,
  type Capability,
} from '@openlisten/core';
import { and, count, eq, isNull, ne } from 'drizzle-orm';

import { actionOrigin } from '../auth/actionOrigin.ts';
import { actionScope } from '../auth/actionScope.ts';
import { PAID_PROJECT_CAPABILITIES } from '../constants.ts';
import { selectProject } from '../projects/selectProject.ts';
import { xStartConsentSchema, projectIdSchema } from '../schemas.ts';
import { currentState } from '../server/currentState.ts';
import { settingsDb } from '../server/settingsDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import type { StartOutcome } from '../types.ts';
import { lockProject } from '../projects/lockProject.ts';
import { overKeywordLimit } from '../plans/overKeywordLimit.ts';
import { xQuery } from './xQuery.ts';
import { getSampleProject } from '../projects/queries/getSampleProject.ts';

const { keywordSuggestions, projects, sources } = schema;

export async function startListeningAction(
  projectId: string,
  xConsent: boolean,
): Promise<StartOutcome> {
  if (!(await actionOrigin())) return 'failed';
  const id = projectIdSchema.safeParse(projectId);
  const consent = xStartConsentSchema.safeParse(xConsent);
  if (!id.success || !consent.success) return 'failed';
  const needed: Capability[] = consent.data
    ? PAID_PROJECT_CAPABILITIES
    : ['manage-project'];
  const context = await actionScope(needed, { projectId: id.data });
  if (context === null) return 'failed';
  if (await getSampleProject(id.data)) return 'failed';
  const packs = await serverPacks();
  const scope = await settingsDb(context);
  if (scope.state !== 'ready') return 'failed';
  const { db, workspaceId } = scope;
  const outcome = await db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    if ((await currentState(tx, workspaceId)) !== 'ready') return 'failed';
    const effective = await effectiveConfig(tx, process.env, workspaceId);
    if (effective.status !== 'ok') return 'failed';
    const project = await lockProject(tx, context, id.data, true);
    if (project === null) return 'failed';
    if (project.keywords.length === 0) return 'no-keywords';
    if (overKeywordLimit(effective.plan, project.keywords))
      return 'plan-keywords';
    if (effective.plan !== null) {
      const [live] = await tx
        .select({ total: count() })
        .from(projects)
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.draft, false),
            isNull(projects.deletedAt),
            eq(projects.sample, false),
          ),
        );
      if ((live?.total ?? 0) >= effective.plan.maxProjects)
        return 'plan-projects';
    }
    const [xSource] = await tx
      .select({ id: sources.id })
      .from(sources)
      .where(and(eq(sources.projectId, id.data), eq(sources.type, 'x')));
    const xReady =
      xSource !== undefined && effective.config.X_BEARER_TOKEN !== undefined;
    if (consent.data && !xReady) return 'x-unavailable';
    if (
      consent.data &&
      xQuery(effective.config, project, projectPacks(packs, project)).status ===
        'invalid'
    )
      return 'x-query';
    await tx
      .update(keywordSuggestions)
      .set({ status: 'dismissed' })
      .where(
        and(
          eq(keywordSuggestions.projectId, id.data),
          eq(keywordSuggestions.status, 'pending'),
        ),
      );
    await tx
      .update(sources)
      .set({ enabled: true })
      .where(
        consent.data
          ? eq(sources.projectId, id.data)
          : and(eq(sources.projectId, id.data), ne(sources.type, 'x')),
      );
    await tx
      .update(projects)
      .set({ draft: false })
      .where(eq(projects.id, id.data));
    return 'ok';
  });
  if (outcome === 'ok') await selectProject(id.data);
  return outcome;
}
