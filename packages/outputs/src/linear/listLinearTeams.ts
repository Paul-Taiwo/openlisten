import { LINEAR_TEAMS_QUERY } from '../constants.ts';
import { linearTeamsSchema } from '../schemas.ts';
import type { LinearTeamsPage, OutputOptions } from '../types.ts';
import { linearRequest } from './linearRequest.ts';

export async function listLinearTeams(
  authorization: string,
  after: string | null,
  options: OutputOptions,
): Promise<LinearTeamsPage> {
  const result = await linearRequest(
    authorization,
    LINEAR_TEAMS_QUERY,
    { after },
    linearTeamsSchema,
    options,
  );
  return {
    organization: result.organization,
    teams: result.teams.nodes,
    next: result.teams.pageInfo.hasNextPage
      ? result.teams.pageInfo.endCursor
      : null,
  };
}
