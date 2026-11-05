import 'server-only';

import {
  OAUTH_REQUEST_TIMEOUT_MS,
  claimDestinationCallback,
  finishDestinationExchange,
  safeErrorDiagnostic,
  schema,
  workspaceFetch,
  type ConnectExchangeResult,
  type Db,
} from '@openlisten/core';
import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';

import {
  CONNECT_FAILED_LOG,
  CONNECT_FINISH_ATTEMPTS,
  CONNECT_REVIEW_PATH,
  CONNECT_RESULT_PARAM,
  SESSION_COOKIE,
} from '../constants.ts';
import { adminSettingsHealthy } from '../auth/adminSettingsHealthy.ts';
import { connectCallbackQuerySchema, oauthProviderSchema } from '../schemas.ts';
import { serverConfig } from '../server/serverConfig.ts';
import { serverAccounts } from '../server/serverAccounts.ts';
import { serverDb } from '../server/serverDb.ts';
import { serverLogger } from '../server/serverLogger.ts';
import { settingsUrl } from '../settings/settingsUrl.ts';
import { setupUrl } from '../setup/setupUrl.ts';
import type { ConnectResult } from '../types.ts';
import { scopeWorkspace } from '../workspaces/scopeWorkspace.ts';
import { callbackUrl } from './callbackUrl.ts';
import { exchangeDestinationCode } from './exchangeDestinationCode.ts';
import { liveRouteAuthority } from './liveRouteAuthority.ts';

function landing(projectId: string | null, result: ConnectResult): string {
  const url = new URL(settingsUrl(projectId, 'routes'), 'http://local');
  url.searchParams.set(CONNECT_RESULT_PARAM, result);
  return `${url.pathname}${url.search}`;
}

async function draftLanding(
  db: Db,
  projectId: string,
  outcome: { intent: string } | { result: ConnectResult },
): Promise<string | null> {
  const [project] = await db
    .select({ draft: schema.projects.draft })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId));
  if (project?.draft !== true) return null;
  const url = new URL(setupUrl(projectId, 'routes'), 'http://local');
  if ('intent' in outcome) url.searchParams.set('intent', outcome.intent);
  else url.searchParams.set(CONNECT_RESULT_PARAM, outcome.result);
  return `${url.pathname}${url.search}`;
}

function logFailure(error: unknown): void {
  serverLogger().error(
    {
      operation: 'destination-connect.callback',
      ...safeErrorDiagnostic(error),
    },
    CONNECT_FAILED_LOG,
  );
}

export async function destinationCallback(
  requestUrl: string,
  providerParam: string,
): Promise<string> {
  try {
    const provider = oauthProviderSchema.safeParse(providerParam);
    const query = connectCallbackQuerySchema.safeParse(
      Object.fromEntries(new URL(requestUrl).searchParams),
    );
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!provider.success || !query.success || token === undefined)
      return landing(null, 'refused');
    const actor = await serverAccounts().resolve(token);
    const redirectUri = callbackUrl(provider.data, serverConfig().APP_URL);
    if (
      actor === null ||
      redirectUri === null ||
      !(await adminSettingsHealthy())
    )
      return landing(null, 'refused');
    const db = serverDb();
    const selected = await scopeWorkspace(db, actor.userId, null);
    if (selected.status !== 'ok') return landing(null, 'refused');
    const outcome = await claimDestinationCallback(db, process.env, {
      provider: provider.data,
      state: query.data.state,
      actorId: actor.userId,
      sessionId: actor.sessionId,
      issuer: query.data.iss ?? null,
      redirectUri,
      selectedWorkspaceId: selected.workspace.id,
      denied: query.data.error !== undefined,
      now: new Date(),
      authorize: liveRouteAuthority(token, actor.sessionId),
    });
    if (outcome.status === 'denied')
      return (
        (await draftLanding(db, outcome.projectId, { result: 'denied' })) ??
        landing(outcome.projectId, 'denied')
      );
    if (outcome.status !== 'claimed') return landing(null, outcome.status);
    const { claim } = outcome;
    let result: ConnectExchangeResult = { kind: 'uncertain' };
    try {
      result =
        query.data.code === undefined
          ? { kind: 'rejected' }
          : await exchangeDestinationCode(claim, query.data.code, {
              fetch: workspaceFetch(db, claim.workspaceId, 'provider-oauth'),
              now: () => new Date(),
              timeoutMs: OAUTH_REQUEST_TIMEOUT_MS,
            });
    } catch (error) {
      logFailure(error);
    }
    const store = (exchanged: ConnectExchangeResult) =>
      finishDestinationExchange(db, process.env, {
        intentId: claim.intentId,
        executionToken: claim.executionToken,
        result: exchanged,
        now: new Date(),
      });
    let stored: Awaited<ReturnType<typeof store>> | null = null;
    for (
      let attempt = 0;
      attempt < CONNECT_FINISH_ATTEMPTS && stored === null;
      attempt += 1
    )
      stored = await store(result).catch((error: unknown) => {
        logFailure(error);
        return null;
      });
    if (stored === null && result.kind === 'staged')
      await store({ kind: 'unstored', staged: result.staged }).catch(
        logFailure,
      );
    const ended = stored === 'failed' ? 'failed' : 'uncertain';
    const inSetup = await draftLanding(
      db,
      claim.projectId,
      stored === 'staged' ? { intent: claim.intentId } : { result: ended },
    );
    if (inSetup !== null) return inSetup;
    if (stored === 'staged')
      return `${CONNECT_REVIEW_PATH}?${new URLSearchParams({
        project: claim.projectId,
        intent: claim.intentId,
      }).toString()}`;
    return landing(claim.projectId, ended);
  } catch (error) {
    logFailure(error);
    return landing(null, 'failed');
  }
}
