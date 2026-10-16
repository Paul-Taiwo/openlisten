import { schema, workspaceFetch, workspaceState } from '@openlisten/core';
import { readRouteOutput, validRouteOutput } from '@openlisten/outputs';
import { and, eq } from 'drizzle-orm';

import type {
  CreateLinearIssueArgs,
  LinearIssueToolResult,
  McpDeps,
} from '../types.ts';
import { McpToolError } from './mcpToolError.ts';
import { resolveProject } from './resolveProject.ts';
import { workspaceConfig } from './workspaceConfig.ts';

const { mentions, routes } = schema;

export async function createLinearIssueFromMention(
  deps: McpDeps,
  args: CreateLinearIssueArgs,
): Promise<LinearIssueToolResult> {
  const { db, config } = deps;
  const project = await resolveProject(db, args.project);
  const settings = await workspaceConfig(deps, project.workspaceId);
  const [mention] = await db
    .select()
    .from(mentions)
    .where(
      and(eq(mentions.id, args.mention_id), eq(mentions.projectId, project.id)),
    );
  if (mention === undefined) {
    throw new McpToolError(
      `Mention ${args.mention_id} is not in project ${project.name}`,
    );
  }
  const { label, parentLabel, sentiment, relevance } = mention;
  if (
    label === null ||
    parentLabel === null ||
    sentiment === null ||
    relevance === null
  ) {
    throw new McpToolError('This mention has not been classified yet');
  }
  const key = config.ENCRYPTION_KEY;
  if (key === undefined) {
    throw new McpToolError(
      'Set ENCRYPTION_KEY so the Linear route can be read',
    );
  }
  if (
    (await workspaceState(db, key, project.workspaceId, validRouteOutput)) !==
    'ready'
  ) {
    throw new McpToolError(
      'This workspace’s saved routes can’t be used yet. Open Openlisten to check them.',
    );
  }
  const linearRoutes = await db
    .select()
    .from(routes)
    .where(
      and(eq(routes.projectId, project.id), eq(routes.outputType, 'linear')),
    );
  const outputs = linearRoutes.flatMap((route) => {
    const output = readRouteOutput(
      route,
      key,
      project.workspaceId,
      deps.logger,
    );
    if (output === null) return [];
    return output.kind === 'linear' ? [output] : [];
  });
  const [first] = outputs;
  if (first === undefined) {
    throw new McpToolError(
      `Project ${project.name} has no readable Linear route`,
    );
  }
  const teams = outputs.map((output) => output.teamId).join(', ');
  let chosen = first;
  if (args.team_id === undefined) {
    if (outputs.length > 1) {
      throw new McpToolError(`Pass team_id. Teams: ${teams}`);
    }
  } else {
    const teamId = args.team_id;
    const routed = outputs.find((output) => output.teamId === teamId);
    if (routed === undefined) {
      throw new McpToolError(
        `Team ${teamId} has no Linear route in ${project.name}. Teams: ${teams}`,
      );
    }
    chosen = routed;
  }
  const issue = await deps.createLinearIssue(
    chosen,
    {
      project: { id: project.id, name: project.name },
      mention: { ...mention, label, parentLabel, sentiment, relevance },
    },
    {
      timeoutMs: settings.OUTPUT_REQUEST_TIMEOUT_MS,
      fetch: workspaceFetch(db, project.workspaceId, 'credentialed'),
      now: deps.now,
    },
  );
  return { issueUrl: issue.issueUrl, created: issue.created };
}
