import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { OAUTH_PROVIDERS } from '../constants.ts';
import { oauthApplications } from '../db/schema.ts';
import type {
  Db,
  DbTransaction,
  EnvSource,
  OAuthApplicationSummary,
} from '../types.ts';
import { openOAuthApplication } from './openOAuthApplication.ts';

export async function readOAuthApplications(
  db: Db | DbTransaction,
  env: EnvSource,
): Promise<OAuthApplicationSummary[]> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const rows = await db
    .select()
    .from(oauthApplications)
    .where(eq(oauthApplications.isCurrent, true));
  return OAUTH_PROVIDERS.map((provider): OAuthApplicationSummary => {
    const row = rows.find((candidate) => candidate.provider === provider);
    if (row === undefined)
      return {
        provider,
        applicationId: null,
        revision: null,
        enabled: false,
        credentialError: false,
        status: 'missing',
      };
    const summary = {
      provider,
      applicationId: row.id,
      revision: row.revision,
      enabled: row.enabled,
      credentialError: row.credentialErrorRevision === row.revision,
    };
    if (key === undefined) return { ...summary, status: 'locked' };
    return {
      ...summary,
      status: openOAuthApplication(row, key) === null ? 'invalid' : 'saved',
    };
  });
}
