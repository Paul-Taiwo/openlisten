import { count, eq } from 'drizzle-orm';

import { workspaces } from '../db/schema.ts';
import { signupSettings } from '../plans/signupSettings.ts';
import { readAdminSettings } from '../settings/readAdminSettings.ts';
import type { DbTransaction, SignupRoom } from '../types.ts';
import { lockSignups } from './lockSignups.ts';

export async function lockSignupRoom(
  tx: DbTransaction,
): Promise<SignupRoom | null> {
  await lockSignups(tx);
  const state = await readAdminSettings(tx);
  if (state.status !== 'ok') return null;
  const signup = signupSettings(state.settings);
  const [taken] = await tx
    .select({ total: count() })
    .from(workspaces)
    .where(eq(workspaces.plan, signup.plan));
  return { signup, room: (taken?.total ?? 0) < signup.maxWorkspaces };
}
