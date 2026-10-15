import 'server-only';

import { projectCap, schema, type WorkspaceContext } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { envCap } from '../budget/envCap.ts';
import { LOCAL_LLM_PROVIDER } from '../constants.ts';
import { runtimeConfig } from '../server/runtimeConfig.ts';
import { serverDb } from '../server/serverDb.ts';
import type { CostData } from '../types.ts';

const { projects, sources } = schema;

export async function costData(
  context: WorkspaceContext,
  projectId: string,
): Promise<CostData> {
  const { config } = await runtimeConfig(context);
  const db = serverDb();
  const [xCapUsd, llmBudgetUsd, [xSource], [caps]] = await Promise.all([
    projectCap(db, projectId, 'x', envCap('x', config)),
    projectCap(db, projectId, 'llm', envCap('llm', config)),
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
    pollIntervalMinutes:
      xSource?.pollIntervalMinutes ?? config.X_POLL_INTERVAL_MINUTES,
    previewWorstCaseUsd:
      config.X_PREVIEW_MAX_RESULTS * config.X_PRICE_PER_POST_READ,
  };
}
