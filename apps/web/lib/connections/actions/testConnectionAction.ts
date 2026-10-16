'use server';

import { workspaceFetch } from '@openlisten/core';
import { checkLlm } from '@openlisten/llm';
import { checkBluesky, checkGitHub, checkReddit } from '@openlisten/sources';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { recheckScope } from '../../auth/recheckScope.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import {
  CONNECTION_TESTS_KEY,
  CONNECTION_TESTS_MAX,
  CONNECTION_TESTS_WINDOW_SECONDS,
  LOCAL_LLM_PROVIDER,
} from '../../constants.ts';
import { testConnectionInputSchema } from '../../schemas.ts';
import { reserveScopedLimit } from '../../server/reserveScopedLimit.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { CheckOutcome, ConnectionsForm } from '../../types.ts';
import { formConfig } from '../formConfig.ts';

export async function testConnectionAction(
  projectId: string,
  kind: string,
  form: Pick<ConnectionsForm, 'set' | 'clear'>,
  password: unknown,
): Promise<CheckOutcome> {
  const admitted = await admitScopedAction(
    ['manage-settings'],
    { projectId },
    testConnectionInputSchema,
    { kind, form, password },
  );
  if (admitted.status !== 'admitted') return 'invalid';
  const { context, input } = admitted;
  const config = await formConfig(context, input.form);
  if (config === null) return 'invalid';
  const local =
    input.kind === 'ai' && config.LLM_PROVIDER === LOCAL_LLM_PROVIDER;
  const gate = local ? await stepUpGate(context, input.password) : null;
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
  if (input.kind === 'ai') return (await checkLlm(config, fetcher)).status;
  if (input.kind === 'github') return checkGitHub(config, fetcher);
  if (input.kind === 'bluesky') return checkBluesky(config, fetcher);
  return checkReddit(config, fetcher);
}
