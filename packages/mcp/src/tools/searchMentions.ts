import { CORE_LABELS, schema } from '@openlisten/core';
import { and, desc, eq, gte, isNull, or, sql } from 'drizzle-orm';

import { UNTRUSTED_NOTE } from '../constants.ts';
import type { McpDeps, MentionsResult, SearchMentionsArgs } from '../types.ts';
import { resolveProject } from './resolveProject.ts';
import { requireMcpCapability } from './requireMcpCapability.ts';
import { toMentionResult } from './toMentionResult.ts';

const { mentions } = schema;

export async function searchMentions(
  deps: McpDeps,
  args: SearchMentionsArgs,
): Promise<MentionsResult> {
  const context = await requireMcpCapability(deps, 'read');
  const project = await resolveProject(
    deps.db,
    context.workspaceId,
    args.project,
  );
  const parent = CORE_LABELS.find((core) => core === args.label);
  const rows = await deps.db
    .select()
    .from(mentions)
    .where(
      and(
        eq(mentions.projectId, project.id),
        isNull(mentions.duplicateOf),
        args.query === undefined
          ? undefined
          : sql`to_tsvector('simple', ${mentions.text}) @@ websearch_to_tsquery('simple', ${args.query})`,
        args.label === undefined
          ? undefined
          : or(
              eq(mentions.label, args.label),
              parent === undefined
                ? undefined
                : eq(mentions.parentLabel, parent),
            ),
        args.source === undefined
          ? undefined
          : eq(mentions.sourceType, args.source),
        args.since === undefined
          ? undefined
          : gte(mentions.createdAt, new Date(args.since)),
      ),
    )
    .orderBy(desc(mentions.createdAt))
    .limit(args.limit);
  return { untrusted: UNTRUSTED_NOTE, mentions: rows.map(toMentionResult) };
}
