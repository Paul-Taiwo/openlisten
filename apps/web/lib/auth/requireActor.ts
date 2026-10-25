import 'server-only';

import { tenancyEnabled } from '@openlisten/core';
import { redirect } from 'next/navigation';

import { LOGIN_PATH } from '../constants.ts';
import { currentActor } from './currentActor.ts';

export async function requireActor() {
  const actor = await currentActor();
  if (actor === null || (!tenancyEnabled() && !actor.superAdmin))
    redirect(LOGIN_PATH);
  return actor;
}
