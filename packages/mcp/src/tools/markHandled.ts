import { schema } from '@openlisten/core';
import { and, eq, or } from 'drizzle-orm';

import type { MarkHandledArgs, MarkHandledResult, McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';
import { resolveProject } from './resolveProject.ts';

const { mentions } = schema;

export async function markHandled(
  deps: McpDeps,
  args: MarkHandledArgs,
): Promise<MarkHandledResult> {
  const project = await resolveProject(deps.db, args.project);
  const [selected] = await deps.db
    .select({ id: mentions.id, duplicateOf: mentions.duplicateOf })
    .from(mentions)
    .where(and(eq(mentions.id, args.id), eq(mentions.projectId, project.id)));
  if (selected === undefined) {
    throw new McpToolError(
      `Mention ${args.id} is not in project ${project.name}`,
    );
  }
  let originalId = selected.id;
  if (selected.duplicateOf !== null) originalId = selected.duplicateOf;
  const updated = await deps.db
    .update(mentions)
    .set({ handled: true })
    .where(
      and(
        eq(mentions.projectId, project.id),
        or(eq(mentions.id, originalId), eq(mentions.duplicateOf, originalId)),
      ),
    )
    .returning({ id: mentions.id });
  return { id: args.id, handled: updated.length };
}
