'use server';

import { SECRET_SETTINGS_KEYS, workspaceFetch } from '@openlisten/core';
import { checkLlm } from '@openlisten/llm';
import { checkBluesky, checkGitHub, checkReddit } from '@openlisten/sources';

import { admitScopedAction } from '../../auth/admitScopedAction.ts';
import { authorizeChange } from '../../auth/authorizeChange.ts';
import { stepUpGate } from '../../auth/stepUpGate.ts';
import {
  CONNECTION_TEST_KEYS,
  LLM_PROVIDER_KEYS,
  CONNECTION_TESTS_KEY,
  CONNECTION_TESTS_MAX,
  CONNECTION_TESTS_WINDOW_SECONDS,
} from '../../constants.ts';
import { testConnectionInputSchema } from '../../schemas.ts';
import { reserveScopedLimit } from '../../server/reserveScopedLimit.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { CheckOutcome, ConnectionsForm } from '../../types.ts';
import { formConfig } from '../formConfig.ts';
import { getSampleProject } from '../../projects/queries/getSampleProject.ts';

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
  if (await getSampleProject(projectId)) return 'invalid';
  const { context, input } = admitted;
  const [config, saved] = await Promise.all([
    formConfig(context, input.form),
    formConfig(context, { set: {}, clear: [] }),
  ]);
  if (config === null) return 'invalid';
  const { set, clear } = input.form;
  const keys =
    input.kind === 'ai'
      ? LLM_PROVIDER_KEYS[config.LLM_PROVIDER]
      : CONNECTION_TEST_KEYS[input.kind];
  const sensitive = keys.some((key) =>
    SECRET_SETTINGS_KEYS.some((name) => name === key)
      ? (set[key] ?? '') !== '' || clear.includes(key)
      : config[key] !== saved?.[key],
  );
  const gate = await stepUpGate(context, sensitive ? input.password : null);
  if (sensitive && !gate.proven) return 'password';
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
    (await authorizeChange(gate, db, ['manage-settings'], sensitive)) !== 'ok'
  )
    return 'invalid';
  const fetcher = workspaceFetch(db, context.workspaceId, 'credentialed');
  if (input.kind === 'ai') return (await checkLlm(config, fetcher)).status;
  if (input.kind === 'github') return checkGitHub(config, fetcher);
  if (input.kind === 'bluesky') return checkBluesky(config, fetcher);
  return checkReddit(config, fetcher);
}
