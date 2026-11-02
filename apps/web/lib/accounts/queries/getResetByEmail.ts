import 'server-only';

import { readAdminSettings } from '@openlisten/core';

import { serverDb } from '../../server/serverDb.ts';

export async function getResetByEmail(): Promise<boolean> {
  const state = await readAdminSettings(serverDb());
  return state.status === 'ok' && state.settings.email !== undefined;
}
