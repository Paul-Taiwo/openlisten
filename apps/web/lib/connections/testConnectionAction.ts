'use server';

import { workspaceFetch } from '@openlisten/core';
import { checkLlm } from '@openlisten/llm';
import { checkBluesky, checkGitHub, checkReddit } from '@openlisten/sources';

import { actionScope } from '../auth/actionScope.ts';
import { recheckScope } from '../auth/recheckScope.ts';
import { stepUpGate } from '../auth/stepUpGate.ts';
import {
  CONNECTION_TESTS_KEY,
  CONNECTION_TESTS_MAX,
  CONNECTION_TESTS_WINDOW_SECONDS,
  LOCAL_LLM_PROVIDER,
} from '../constants.ts';
import {
  connectionCheckSchema,
  connectionsFormSchema,
  optionalPasswordSchema,
} from '../schemas.ts';
import { reserveScopedLimit } from '../server/reserveScopedLimit.ts';
import { serverDb } from '../server/serverDb.ts';
import type { CheckOutcome, ConnectionsForm } from '../types.ts';
import { formConfig } from './formConfig.ts';

export async function testConnectionAction(
  projectId: string,
  kind: string,
  form: Pick<ConnectionsForm, 'set' | 'clear'>,
  password: unknown,
): Promise<CheckOutcome> {
  const context = await actionScope(['manage-settings'], { projectId });
  if (context === null) return 'invalid';
  const check = connectionCheckSchema.safeParse(kind);
  const values = connectionsFormSchema
    .pick({ set: true, clear: true })
    .safeParse(form);
  const typed = optionalPasswordSchema.safeParse(password);
  if (!check.success || !values.success || !typed.success) return 'invalid';
  const config = await formConfig(context, values.data);
  if (config === null) return 'invalid';
  const local =
    check.data === 'ai' && config.LLM_PROVIDER === LOCAL_LLM_PROVIDER;
  const gate = local ? await stepUpGate(context, typed.data) : null;
  if (gate?.proven === false) return 'password';
  if (
    !(await reserveScopedLimit(
      CONNECTION_TESTS_KEY,
      context.workspaceId,
      CONNECTION_TESTS_MAX,
      CONNECTION_TESTS_WINDOW_SECONDS,
    ))
  )
    return 'busy';
  const db = serverDb();
  if (
    gate === null
      ? !(await recheckScope(db, context, ['manage-settings']))
      : !(await gate.holds(db, ['manage-settings']))
  )
    return 'invalid';
  const fetcher = workspaceFetch(db, context.workspaceId, 'credentialed');
  if (check.data === 'ai') return (await checkLlm(config, fetcher)).status;
  if (check.data === 'github') return checkGitHub(config, fetcher);
  if (check.data === 'bluesky') return checkBluesky(config, fetcher);
  return checkReddit(config, fetcher);
}
