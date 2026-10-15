import 'server-only';

import { redirect } from 'next/navigation';

import { LOGIN_PATH } from '../constants.ts';
import { requireActor } from './requireActor.ts';

export async function requireOperator() {
  const actor = await requireActor();
  if (!actor.operator) redirect(LOGIN_PATH);
  return actor;
}
