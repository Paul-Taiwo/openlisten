import { setHandled } from '@openlisten/core';

import type { MarkHandledArgs, MarkHandledResult, McpDeps } from '../types.ts';
import { McpToolError } from './mcpToolError.ts';
import { requireOperatorSettings } from './requireOperatorSettings.ts';
import { resolveProject } from './resolveProject.ts';

export async function markHandled(
  deps: McpDeps,
  args: MarkHandledArgs,
): Promise<MarkHandledResult> {
  await requireOperatorSettings(deps);
  const project = await resolveProject(deps.db, args.project);
  const handled = await setHandled(deps.db, project.id, args.id, true);
  if (handled === null) {
    throw new McpToolError(
      `Mention ${args.id} is not in project ${project.name}`,
    );
  }
  return { id: args.id, handled };
}
