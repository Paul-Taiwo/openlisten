import 'server-only';

import { readOperatorSettings } from '@openlisten/core';

import { serverDb } from '../server/serverDb.ts';
import type { ShellData } from '../types.ts';

export async function settingsUpgrade(
  operator: boolean,
): Promise<ShellData['upgrade']> {
  const settings = await readOperatorSettings(serverDb());
  if (settings.status !== 'pending') return null;
  return operator ? 'operator' : 'member';
}
