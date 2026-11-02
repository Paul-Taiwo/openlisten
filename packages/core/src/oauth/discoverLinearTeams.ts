import { eq } from 'drizzle-orm';

import {
  LINEAR_TEAMS_LISTED_MAX,
  OAUTH_INTENT_PAYLOAD_VERSION,
} from '../constants.ts';
import { oauthIntents } from '../db/schema.ts';
import type {
  Db,
  DbTransaction,
  LinearTeamsPage,
  StagedIntentRequest,
  TeamDiscoveryResult,
} from '../types.ts';
import { readStagedIntent } from './readStagedIntent.ts';
import { sealOAuthIntent } from './sealOAuthIntent.ts';

export async function discoverLinearTeams(
  db: Db,
  key: string,
  request: Omit<StagedIntentRequest, 'now'> & {
    clock: () => Date;
    more: boolean;
    authorize: (tx: DbTransaction) => Promise<boolean>;
  },
  listTeams: (
    authorization: string,
    after: string | null,
  ) => Promise<LinearTeamsPage>,
): Promise<TeamDiscoveryResult> {
  const started = request.clock();
  const read = await db.transaction(async (tx) => {
    const admitted = await readStagedIntent(tx, key, {
      ...request,
      now: started,
    });
    if (admitted.status !== 'ok') return admitted;
    if (!(await request.authorize(tx)))
      return { status: 'unavailable' as const };
    return admitted;
  });
  if (read.status !== 'ok') return read;
  const { staged } = read;
  if (staged.provider !== 'linear') return { status: 'unavailable' };
  if (new Date(staged.accessExpiresAt) <= started) return { status: 'expired' };
  const previous = request.more ? staged.teams : null;
  if (request.more && (previous?.next ?? null) === null)
    return { status: 'complete' };
  const page = await listTeams(
    `Bearer ${staged.accessToken}`,
    previous?.next ?? null,
  );
  return db.transaction(async (tx): Promise<TeamDiscoveryResult> => {
    const now = request.clock();
    const admitted = await readStagedIntent(tx, key, { ...request, now });
    if (admitted.status !== 'ok') return admitted;
    if (new Date(staged.accessExpiresAt) <= now) return { status: 'expired' };
    if (!(await request.authorize(tx))) return { status: 'unavailable' };
    if (admitted.intent.payload !== read.intent.payload)
      return { status: 'changed' };
    if (previous !== null && previous.organizationId !== page.organization.id)
      return { status: 'changed' };
    const known = new Set(previous?.teams.map(({ id }) => id));
    const teams = [
      ...(previous?.teams ?? []),
      ...page.teams.filter(({ id }) => !known.has(id)),
    ];
    if (teams.length > LINEAR_TEAMS_LISTED_MAX) return { status: 'too-many' };
    const discovery = {
      organizationId: page.organization.id,
      organizationName: page.organization.name,
      teams,
      next: page.next,
      loadedAt: previous?.loadedAt ?? started.toISOString(),
    };
    await tx
      .update(oauthIntents)
      .set({
        payload: sealOAuthIntent(
          {
            version: OAUTH_INTENT_PAYLOAD_VERSION,
            verifier: null,
            staged: { ...staged, teams: discovery },
          },
          key,
          read.intent.id,
          read.intent.projectId,
        ),
        updatedAt: now,
      })
      .where(eq(oauthIntents.id, read.intent.id));
    return {
      status: 'ok',
      organizationName: discovery.organizationName,
      teams: discovery.teams,
      more: discovery.next !== null,
    };
  });
}
