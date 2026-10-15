'use server';

import { projectPacks } from '@openlisten/core';

import { actionScope } from '../auth/actionScope.ts';
import { lockProject } from '../projects/lockProject.ts';
import { projectChangeSchema, projectIdSchema } from '../schemas.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverPacks } from '../server/serverPacks.ts';
import { applyProduct } from '../setup/applyProduct.ts';
import { applyRegion } from '../setup/applyRegion.ts';
import { uniqueChoices } from '../setup/uniqueChoices.ts';
import { xQuery } from '../setup/xQuery.ts';
import type { ProjectChange, ProjectSaveOutcome } from '../types.ts';
import { applyLiveKeywords } from './applyLiveKeywords.ts';
import { proposedProject } from './proposedProject.ts';
import { xPolling } from './xPolling.ts';

export async function saveProjectAction(
  projectId: string,
  change: ProjectChange,
): Promise<ProjectSaveOutcome> {
  const context = await actionScope(['manage-project'], { projectId });
  if (context === null) return 'invalid';
  const id = projectIdSchema.safeParse(projectId);
  const parsed = projectChangeSchema.safeParse(change);
  if (!id.success || !parsed.success) return 'invalid';
  const installed = await serverPacks();
  const effective = await runtimeConfig(context);
  return serverDb().transaction(async (tx) => {
    const project = await lockProject(tx, context, id.data, false);
    if (project === null) return 'invalid';
    const proposed = proposedProject(project, parsed.data);
    if (proposed.keywords.length === 0) return 'no-keywords';
    if (await xPolling(tx, project.id)) {
      if (effective.status === 'unreadable') return 'failed';
      const query = xQuery(
        effective.config,
        proposed,
        projectPacks(installed, proposed),
      );
      if (query.status === 'invalid') return 'x-query';
    }
    switch (parsed.data.kind) {
      case 'product':
        return applyProduct(tx, project.id, parsed.data.product);
      case 'keywords':
        await applyLiveKeywords(
          tx,
          project,
          uniqueChoices(parsed.data.choices),
        );
        return 'ok';
      case 'region':
        return (await applyRegion(
          tx,
          project,
          parsed.data.packs,
          installed.map((pack) => pack.id),
        ))
          ? 'ok'
          : 'invalid';
      case 'term':
        return 'invalid';
    }
  });
}
