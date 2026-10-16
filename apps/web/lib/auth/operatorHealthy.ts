import 'server-only';

import { operatorConfig } from '@openlisten/core';

import { serverDb } from '../server/serverDb.ts';

export async function operatorHealthy(): Promise<boolean> {
  return (await operatorConfig(serverDb(), process.env)).status === 'ok';
}
