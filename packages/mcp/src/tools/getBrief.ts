import { localDate, schema } from '@openlisten/core';
import { and, eq } from 'drizzle-orm';

import { UNTRUSTED_NOTE } from '../constants.ts';
import type { BriefResult, GetBriefArgs, McpDeps } from '../types.ts';
import { resolveProject } from './resolveProject.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';
import { workspaceConfig } from './workspaceConfig.ts';

const { briefs } = schema;

export async function getBrief(
  deps: McpDeps,
  args: GetBriefArgs,
): Promise<BriefResult> {
  const context = await requireMcpCapability(deps, 'read');
  const project = await resolveProject(
    deps.db,
    context.workspaceId,
    args.project,
  );
  const date =
    args.date ??
    localDate(
      deps.now(),
      (await workspaceConfig(deps, project.workspaceId)).BRIEF_TIMEZONE,
    );
  const [brief] = await deps.db
    .select({ body: briefs.body })
    .from(briefs)
    .where(and(eq(briefs.projectId, project.id), eq(briefs.date, date)));
  return {
    untrusted: UNTRUSTED_NOTE,
    date,
    found: brief !== undefined,
    body: brief === undefined ? null : brief.body,
  };
}
