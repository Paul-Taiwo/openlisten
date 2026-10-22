import 'server-only';

import { ACCOUNT_WEB_NAMESPACE, createMcpTokens } from '@openlisten/core';

import { serverDb } from './serverDb.ts';
import { serverRedis } from './serverRedis.ts';

let tokens: ReturnType<typeof createMcpTokens> | undefined;

export function serverMcpTokens(): ReturnType<typeof createMcpTokens> {
  tokens ??= createMcpTokens({
    db: serverDb(),
    redis: serverRedis(),
    now: () => new Date(),
    namespace: ACCOUNT_WEB_NAMESPACE,
    env: process.env,
  });
  return tokens;
}
