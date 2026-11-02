import { LINEAR_PAYLOAD_VERSION } from '@openlisten/core';

import { LINEAR_TEAM_QUERY } from '../constants.ts';
import { linearTeamSchema } from '../schemas.ts';
import type { LinearTransport } from '../types.ts';

export async function checkLinearTeam(
  transport: LinearTransport,
): Promise<boolean> {
  const result = await transport.send(
    'team-test',
    null,
    LINEAR_TEAM_QUERY,
    { id: transport.teamId },
    linearTeamSchema,
    (value) => ({
      version: LINEAR_PAYLOAD_VERSION,
      operation: 'team-test',
      outcome: 'ok',
      found: value.team !== null,
    }),
  );
  return result.team !== null;
}
