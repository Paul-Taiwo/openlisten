import 'server-only';

import { schema, SETTINGS_ROW_ID } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { serverDb } from '../../server/serverDb.ts';

const { instanceState } = schema;

export async function getSetupPending(): Promise<boolean> {
  const [state] = await serverDb()
    .select({ completedAt: instanceState.bootstrapCompletedAt })
    .from(instanceState)
    .where(eq(instanceState.id, SETTINGS_ROW_ID));

  return (state?.completedAt ?? null) === null;
}
