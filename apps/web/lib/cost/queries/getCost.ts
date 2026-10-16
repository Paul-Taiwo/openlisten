import 'server-only';

import { projectCap, schema, capRule, sourceInterval } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { LOCAL_LLM_PROVIDER } from '../../constants.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { CostData, ReadyConfig } from '../../types.ts';

const { projects, sources } = schema;

export async function getCost(
  { config, limits }: ReadyConfig,
  projectId: string,
): Promise<CostData> {
  const db = serverDb();
  const [xCapUsd, llmBudgetUsd, [xSource], [caps]] = await Promise.all([
    projectCap(db, projectId, 'x', capRule('x', config, limits)),
    projectCap(db, projectId, 'llm', capRule('llm', config, limits)),
    db
      .select({ pollIntervalMinutes: sources.pollIntervalMinutes })
      .from(sources)
      .where(and(eq(sources.projectId, projectId), eq(sources.type, 'x'))),
    db
      .select({ x: projects.xCapUsd, llm: projects.llmBudgetUsd })
      .from(projects)
      .where(eq(projects.id, projectId)),
  ]);
  return {
    xReady: xSource !== undefined && config.X_BEARER_TOKEN !== undefined,
    xChosen: xSource !== undefined,
    xCapUsd,
    llmBudgetUsd,
    xCustom: (caps?.x ?? null) !== null,
    llmCustom: (caps?.llm ?? null) !== null,
    llmLocal: config.LLM_PROVIDER === LOCAL_LLM_PROVIDER,
    pollIntervalMinutes: sourceInterval(
      'x',
      xSource === undefined ? null : xSource.pollIntervalMinutes,
      config,
      limits,
    ),
    pollIntervalOverride:
      xSource === undefined ? null : xSource.pollIntervalMinutes,
    interval: {
      workspaceMinutes: config.X_POLL_INTERVAL_MINUTES,
      floorMinutes: limits.POLL_INTERVAL_FLOOR_MINUTES,
    },
    previewWorstCaseUsd:
      config.X_PREVIEW_MAX_RESULTS * config.X_PRICE_PER_POST_READ,
  };
}
