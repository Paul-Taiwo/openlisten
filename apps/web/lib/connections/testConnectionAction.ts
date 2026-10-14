'use server';

import { checkLlm } from '@openlisten/llm';
import { checkBluesky, checkGitHub, checkReddit } from '@openlisten/sources';

import { requireSession } from '../auth/requireSession.ts';
import { connectionCheckSchema, connectionsFormSchema } from '../schemas.ts';
import type { CheckOutcome, ConnectionsForm } from '../types.ts';
import { formConfig } from './formConfig.ts';
import { reserveConnectionTest } from './reserveConnectionTest.ts';

export async function testConnectionAction(
  kind: string,
  form: Pick<ConnectionsForm, 'set' | 'clear'>,
): Promise<CheckOutcome> {
  await requireSession();
  const check = connectionCheckSchema.safeParse(kind);
  const values = connectionsFormSchema
    .pick({ set: true, clear: true })
    .safeParse(form);
  if (!check.success || !values.success) return 'invalid';
  if (!(await reserveConnectionTest())) return 'busy';
  const config = await formConfig(values.data);
  if (config === null) return 'invalid';
  if (check.data === 'ai') return (await checkLlm(config)).status;
  if (check.data === 'github') return checkGitHub(config);
  if (check.data === 'bluesky') return checkBluesky(config);
  return checkReddit(config);
}
