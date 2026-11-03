'use server';

import { effectiveConfig, lockSettings, projectPacks } from '@openlisten/core';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { lockProject } from '../../projects/lockProject.ts';
import { projectChangeInputSchema } from '../../schemas.ts';
import { runtimeConfig } from '../../server/runtimeConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import { serverPacks } from '../../server/serverPacks.ts';
import { applyProduct } from '../../setup/applyProduct.ts';
import { applyRegion } from '../../setup/applyRegion.ts';
import { uniqueChoices } from '../../setup/uniqueChoices.ts';
import { xQuery } from '../../setup/xQuery.ts';
import type { ProjectChange, ProjectSaveOutcome } from '../../types.ts';
import { applyLiveKeywords } from '../applyLiveKeywords.ts';
import { overKeywordLimit } from '../../plans/overKeywordLimit.ts';
import { proposedProject } from '../proposedProject.ts';
import { xPolling } from '../xPolling.ts';

export async function saveProjectAction(
  projectId: string,
  change: ProjectChange,
): Promise<ProjectSaveOutcome> {
  const admitted = await admitScopedAction(
    ['manage-project'],
    { projectId },
    projectChangeInputSchema,
    { projectId, change },
  );
  if (admitted.status !== 'admitted') return 'invalid';
  const { context, input } = admitted;
  const installed = await serverPacks();
  const effective = await runtimeConfig(context);
  return serverDb().transaction(async (tx) => {
    await lockSettings(tx, context.workspaceId);
    const project = await lockProject(tx, context, input.projectId, false);
    if (project === null) return 'invalid';
    const proposed = proposedProject(project, input.change);
    if (proposed.keywords.length === 0) return 'no-keywords';
    if (input.change.kind === 'keywords') {
      const live = await effectiveConfig(tx, process.env, context.workspaceId);
      if (effective.status !== 'ok' || live.status !== 'ok') return 'failed';
      if (overKeywordLimit(live.plan, proposed.keywords, project.keywords))
        return 'plan-keywords';
    }
    if (await xPolling(tx, project.id)) {
      if (effective.status !== 'ok') return 'failed';
      const query = xQuery(
        effective.config,
        proposed,
        projectPacks(installed, proposed),
      );
      if (query.status === 'invalid') return 'x-query';
    }
    switch (input.change.kind) {
      case 'product':
        return applyProduct(tx, project.id, input.change.product);
      case 'keywords':
        await applyLiveKeywords(
          tx,
          project,
          uniqueChoices(input.change.choices),
        );
        return 'ok';
      case 'region':
        return (await applyRegion(
          tx,
          project,
          input.change.packs,
          installed.map((pack) => pack.id),
        ))
          ? 'ok'
          : 'invalid';
      case 'term':
        return 'invalid';
    }
  });
}
