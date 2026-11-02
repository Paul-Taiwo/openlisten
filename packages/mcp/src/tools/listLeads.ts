import { schema } from '@openlisten/core';
import { and, desc, eq, gte, isNull, or } from 'drizzle-orm';

import { LEAD_LABEL, UNTRUSTED_NOTE } from '../constants.ts';
import type { ListLeadsArgs, McpDeps, MentionsResult } from '../types.ts';
import { resolveProject } from './resolveProject.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';
import { toMentionResult } from './toMentionResult.ts';

const { mentions } = schema;

export async function listLeads(
  deps: McpDeps,
  args: ListLeadsArgs,
): Promise<MentionsResult> {
  const context = await requireMcpCapability(deps, 'read');
  const project = await resolveProject(
    deps.db,
    context.workspaceId,
    args.project,
  );
  const rows = await deps.db
    .select()
    .from(mentions)
    .where(
      and(
        eq(mentions.projectId, project.id),
        isNull(mentions.duplicateOf),
        or(
          eq(mentions.label, LEAD_LABEL),
          eq(mentions.parentLabel, LEAD_LABEL),
        ),
        gte(mentions.relevance, args.min_relevance),
        args.since === undefined
          ? undefined
          : gte(mentions.createdAt, new Date(args.since)),
      ),
    )
    .orderBy(desc(mentions.relevance), desc(mentions.createdAt))
    .limit(args.limit);
  return { untrusted: UNTRUSTED_NOTE, mentions: rows.map(toMentionResult) };
}
