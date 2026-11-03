import 'server-only';

import {
  readAdminSettings,
  readSystemEmail,
  schema,
  signupSettings,
} from '@openlisten/core';
import { count, eq } from 'drizzle-orm';

import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';

export async function getSignupOpen(): Promise<boolean> {
  const db = serverDb();
  const state = await readAdminSettings(db);
  if (state.status !== 'ok') return false;
  const signup = signupSettings(state.settings);
  if (!signup.open) return false;
  const [free] = await db
    .select({ total: count() })
    .from(schema.workspaces)
    .where(eq(schema.workspaces.plan, signup.plan));
  if ((free?.total ?? 0) >= signup.maxWorkspaces) return false;
  return (
    (await readSystemEmail(db, serverConfig().ENCRYPTION_KEY)).status === 'ok'
  );
}
