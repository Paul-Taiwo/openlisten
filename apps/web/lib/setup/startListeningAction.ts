'use server';

import { schema } from '@openlisten/core';
import { and, eq, ne } from 'drizzle-orm';

import { requireSession } from '../auth/requireSession.ts';
import { selectProject } from '../projects/selectProject.ts';
import { xStartConsentSchema, projectIdSchema } from '../schemas.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import type { StartOutcome } from '../types.ts';
import { lockDraft } from './lockDraft.ts';
import { xQueryAccepted } from './xQueryAccepted.ts';

const { keywordSuggestions, projects, sources } = schema;

export async function startListeningAction(
  projectId: string,
  xConsent: boolean,
): Promise<StartOutcome> {
  await requireSession();
  const id = projectIdSchema.safeParse(projectId);
  const consent = xStartConsentSchema.safeParse(xConsent);
  if (!id.success || !consent.success) return 'failed';
  const packs = await serverPacks();
  const effective = await runtimeConfig();
  if (effective.status === 'unreadable') return 'failed';
  const outcome = await serverDb().transaction(async (tx) => {
    if (!(await lockDraft(tx, id.data))) return 'failed';
    const [project] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, id.data));
    if (project === undefined) return 'failed';
    if (project.keywords.length === 0) return 'no-keywords';
    const [xSource] = await tx
      .select({ id: sources.id })
      .from(sources)
      .where(and(eq(sources.projectId, id.data), eq(sources.type, 'x')));
    const xReady =
      xSource !== undefined && effective.config.X_BEARER_TOKEN !== undefined;
    if (consent.data && !xReady) return 'x-unavailable';
    if (
      consent.data &&
      !xQueryAccepted(
        effective.config,
        project,
        packs.filter((pack) => project.packs.includes(pack.id)),
      )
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
