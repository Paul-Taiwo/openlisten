import { schema } from '@openlisten/core';
import { and, desc, eq } from 'drizzle-orm';

import { UNTRUSTED_NOTE } from '../constants.ts';
import type { BriefResult, GetBriefArgs, McpDeps } from '../types.ts';
import { resolveProject } from './resolveProject.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';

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
  const [brief] = await deps.db
    .select({ date: briefs.date, body: briefs.body })
    .from(briefs)
    .where(
      and(
        eq(briefs.projectId, project.id),
        args.date === undefined ? undefined : eq(briefs.date, args.date),
      ),
    )
    .orderBy(desc(briefs.date))
    .limit(1);
  return {
    untrusted: UNTRUSTED_NOTE,
    date: brief?.date ?? args.date ?? null,
    found: brief !== undefined,
    body: brief?.body ?? null,
  };
}
