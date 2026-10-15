import { LINEAR_TEAM_QUERY } from '../constants.ts';
import { linearTeamSchema } from '../schemas.ts';
import type { LinearOutputConfig, OutputOptions } from '../types.ts';
import { linearRequest } from './linearRequest.ts';

export async function checkLinearTeam(
  output: LinearOutputConfig,
  options: OutputOptions,
): Promise<boolean> {
  const result = await linearRequest(
    output,
    LINEAR_TEAM_QUERY,
    { id: output.teamId },
    linearTeamSchema,
    options,
  );
  return result.team !== null;
}
