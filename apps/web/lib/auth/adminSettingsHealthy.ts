import 'server-only';

import { adminConfig } from '@openlisten/core';

import { serverDb } from '../server/serverDb.ts';

export async function adminSettingsHealthy(): Promise<boolean> {
  return (await adminConfig(serverDb(), process.env)).status === 'ok';
}
