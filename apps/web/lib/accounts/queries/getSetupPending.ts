import 'server-only';

import { schema, SETTINGS_ROW_ID } from '@openlisten/core';
import { eq } from 'drizzle-orm';

import { serverDb } from '../../server/serverDb.ts';

const { adminState } = schema;

export async function getSetupPending(): Promise<boolean> {
  const [state] = await serverDb()
    .select({ completedAt: adminState.bootstrapCompletedAt })
    .from(adminState)
    .where(eq(adminState.id, SETTINGS_ROW_ID));

  return (state?.completedAt ?? null) === null;
}
