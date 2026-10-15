'use server';

import { checkLlm } from '@openlisten/llm';
import { checkBluesky, checkGitHub, checkReddit } from '@openlisten/sources';

import { confirmAccountPassword } from '../auth/confirmAccountPassword.ts';
import { requireSession } from '../auth/requireSession.ts';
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
import { reserveRateLimit } from '../server/reserveRateLimit.ts';
import type { CheckOutcome, ConnectionsForm } from '../types.ts';
import { formConfig } from './formConfig.ts';

export async function testConnectionAction(
  projectId: string,
  kind: string,
  form: Pick<ConnectionsForm, 'set' | 'clear'>,
  password: unknown,
): Promise<CheckOutcome> {
  await requireSession();
  const check = connectionCheckSchema.safeParse(kind);
  const values = connectionsFormSchema
    .pick({ set: true, clear: true })
    .safeParse(form);
  const typed = optionalPasswordSchema.safeParse(password);
  if (!check.success || !values.success || !typed.success) return 'invalid';
  if (
    !(await reserveRateLimit(
      CONNECTION_TESTS_KEY,
      CONNECTION_TESTS_MAX,
      CONNECTION_TESTS_WINDOW_SECONDS,
    ))
  )
    return 'busy';
  const config = await formConfig(projectId, values.data);
  if (config === null) return 'invalid';
  if (
    check.data === 'ai' &&
    config.LLM_PROVIDER === LOCAL_LLM_PROVIDER &&
    (typed.data === null || !(await confirmAccountPassword(typed.data)))
  )
    return 'password';
  if (check.data === 'ai') return (await checkLlm(config)).status;
  if (check.data === 'github') return checkGitHub(config);
  if (check.data === 'bluesky') return checkBluesky(config);
  return checkReddit(config);
}
