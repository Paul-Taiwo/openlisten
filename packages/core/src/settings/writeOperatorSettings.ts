import { eq, sql } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { operatorProblems } from '../config/operatorProblems.ts';
import {
  INSTANCE_SECRETS_CONTEXT,
  INSTANCE_SETTINGS_LOCK_KEY,
  SETTINGS_ROW_ID,
} from '../constants.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { instanceSettings } from '../db/schema.ts';
import { operatorSettingsSchema } from '../schemas.ts';
import type {
  Db,
  DbTransaction,
  EnvSource,
  OperatorChange,
  OperatorWriteOutcome,
} from '../types.ts';
import { parseJson } from './parseJson.ts';

function without(
  record: object,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).filter(([name]) => !keys.includes(name)),
  );
}

export async function writeOperatorSettings(
  db: Db,
  env: EnvSource,
  change: OperatorChange,
  now: Date,
  authorize: (tx: DbTransaction) => Promise<boolean>,
): Promise<OperatorWriteOutcome> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  const newPassword = change.email?.password ?? null;
  if (newPassword !== null && key === undefined) return { status: 'no-key' };
  return db.transaction(async (tx): Promise<OperatorWriteOutcome> => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${INSTANCE_SETTINGS_LOCK_KEY}, 0))`,
    );
    const [row] = await tx
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID))
      .for('update');
    if (row === undefined || row.envImportedAt === null)
      return { status: 'import-required' };
    const stored = operatorSettingsSchema.safeParse(parseJson(row.value));
    if (!stored.success) return { status: 'unreadable' };
    if (row.revision !== change.revision) return { status: 'conflict' };
    const requested =
      Object.keys(change.set).length > 0 ||
      change.clear.length > 0 ||
      Object.keys(change.limits).length > 0 ||
      change.clearLimits.length > 0 ||
      change.email !== null;
    if (!requested) return { status: 'ok' };
    if (!(await authorize(tx))) return { status: 'password' };
    const next = operatorSettingsSchema.safeParse({
      values: without({ ...stored.data.values, ...change.set }, change.clear),
      limits: without(
        { ...stored.data.limits, ...change.limits },
        change.clearLimits,
      ),
      email:
        change.email === null
          ? stored.data.email
          : (change.email.settings ?? undefined),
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
    const problems = operatorProblems(next.data);
    if (problems.length > 0) return { status: 'invalid', keys: problems };
    const secrets =
      change.email === null
        ? row.secrets
        : change.email.settings === null
          ? null
          : newPassword === null || key === undefined
            ? row.secrets
            : encryptBound(
                JSON.stringify({ emailPassword: newPassword }),
                key,
                INSTANCE_SECRETS_CONTEXT,
              );
    const value = JSON.stringify(next.data);
    if (value === JSON.stringify(stored.data) && secrets === row.secrets)
      return { status: 'ok' };
    await tx
      .update(instanceSettings)
      .set({ value, secrets, revision: row.revision + 1, updatedAt: now })
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
    return { status: 'ok' };
  });
}
