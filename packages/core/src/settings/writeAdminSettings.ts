import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { adminProblems } from '../config/adminProblems.ts';
import {
  ADMIN_SECRETS_CONTEXT,
  SETTINGS_ROW_ID,
  SYSTEM_EMAIL_SERVER_KEYS,
} from '../constants.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { adminSettings } from '../db/schema.ts';
import { adminSettingsSchema } from '../schemas.ts';
import type {
  Db,
  DbTransaction,
  EnvSource,
  AdminChange,
  AdminWriteOutcome,
} from '../types.ts';
import { lockAdminSettings } from './lockAdminSettings.ts';
import { parseJson } from './parseJson.ts';

function without(
  record: object,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([name]) => !keys.includes(name)),
  );
}

export async function writeAdminSettings(
  db: Db,
  env: EnvSource,
  change: AdminChange,
  now: Date,
  authorize: (tx: DbTransaction) => Promise<boolean>,
): Promise<AdminWriteOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const newPassword = change.email?.password ?? null;
  if (newPassword !== null && key === undefined) return { status: 'no-key' };
  return db.transaction(async (tx): Promise<AdminWriteOutcome> => {
    await lockAdminSettings(tx);
    const [row] = await tx
      .select()
      .from(adminSettings)
      .where(eq(adminSettings.id, SETTINGS_ROW_ID))
      .for('update');
    const current = row ?? {
      value: JSON.stringify(adminSettingsSchema.parse({})),
      secrets: null,
      revision: 0,
    };
    const stored = adminSettingsSchema.safeParse(parseJson(current.value));
    if (!stored.success) return { status: 'unreadable' };
    if (current.revision !== change.revision) return { status: 'conflict' };
    const requested =
      Object.keys(change.set).length > 0 ||
      change.clear.length > 0 ||
      Object.keys(change.limits).length > 0 ||
      change.clearLimits.length > 0 ||
      change.email !== null ||
      change.plans !== null ||
      change.signup !== null;
    if (!requested) return { status: 'ok' };
    if (!(await authorize(tx))) return { status: 'password' };
    const next = adminSettingsSchema.safeParse({
      values: without({ ...stored.data.values, ...change.set }, change.clear),
      limits: without(
        { ...stored.data.limits, ...change.limits },
        change.clearLimits,
      ),
      email:
        change.email === null
          ? stored.data.email
          : (change.email.settings ?? undefined),
      plans: change.plans ?? stored.data.plans,
      signup: change.signup ?? stored.data.signup,
    });
    if (!next.success)
      return {
        status: 'invalid',
        keys: [
          ...new Set(
            next.error.issues.map((issue) =>
              issue.path.length > 1
                ? issue.path.slice(1).map(String).join('.')
                : String(issue.path[0]),
            ),
          ),
        ],
      };
    const problems = adminProblems(next.data);
    if (problems.length > 0) return { status: 'invalid', keys: problems };
    const savedEmail = stored.data.email;
    const nextEmail = next.data.email;
    if (
      savedEmail !== undefined &&
      nextEmail !== undefined &&
      current.secrets !== null &&
      newPassword === null &&
      SYSTEM_EMAIL_SERVER_KEYS.some(
        (name) => savedEmail[name] !== nextEmail[name],
      )
    )
      return { status: 'smtp-password' };
    const secrets =
      change.email === null
        ? current.secrets
        : change.email.settings === null
          ? null
          : newPassword === null || key === undefined
            ? current.secrets
            : encryptBound(
                JSON.stringify({ emailPassword: newPassword }),
                key,
                ADMIN_SECRETS_CONTEXT,
              );
    const value = JSON.stringify(next.data);
    if (value === JSON.stringify(stored.data) && secrets === current.secrets)
      return { status: 'ok' };

    const saved = {
      value,
      secrets,
      revision: current.revision + 1,
      updatedAt: now,
    };
    await tx
      .insert(adminSettings)
      .values({ id: SETTINGS_ROW_ID, ...saved })
      .onConflictDoUpdate({ target: adminSettings.id, set: saved });
    return { status: 'ok' };
  });
}
