import { and, eq, gt } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { LINEAR_TEAM_SELECTION_MAX_AGE_MS } from '../constants.ts';
import { oauthIntents } from '../db/schema.ts';
import type { Db, EnvSource, StagedConnectView } from '../types.ts';
import { openOAuthIntent } from './openOAuthIntent.ts';

export async function readStagedConnect(
  db: Db,
  env: EnvSource,
  request: {
    intentId: string;
    projectId: string;
    actorId: string;
    sessionId: string;
    now: Date;
  },
): Promise<StagedConnectView | null> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return null;
  const [intent] = await db
    .select()
    .from(oauthIntents)
    .where(
      and(
        eq(oauthIntents.id, request.intentId),
        eq(oauthIntents.projectId, request.projectId),
        eq(oauthIntents.actorId, request.actorId),
        eq(oauthIntents.sessionId, request.sessionId),
        eq(oauthIntents.state, 'staged'),
        gt(oauthIntents.stagedExpiresAt, request.now),
      ),
    );
  if (intent === undefined || intent.stagedExpiresAt === null) return null;
  const staged = openOAuthIntent(intent, key)?.staged ?? null;
  if (staged === null) return null;
  const base = {
    intentId: intent.id,
    provider: staged.provider,
    expiresAt: intent.stagedExpiresAt,
    linearTeams: null,
  };
  if (staged.provider === 'slack')
    return { ...base, account: staged.teamName, target: staged.channelName };
  if (staged.provider === 'discord')
    return {
      ...base,
      account: `Server ID ${staged.guildId}`,
      target: `Channel ID ${staged.channelId}`,
    };
  const { teams } = staged;
  return {
    ...base,
    account: teams?.organizationName ?? '',
    target: '',
    linearTeams:
      teams === null
        ? null
        : {
            teams: teams.teams,
            more: teams.next !== null,
            fresh:
              new Date(teams.loadedAt).getTime() +
                LINEAR_TEAM_SELECTION_MAX_AGE_MS >
              request.now.getTime(),
          },
  };
}
