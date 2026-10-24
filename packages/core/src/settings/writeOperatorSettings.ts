import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { operatorProblems } from '../config/operatorProblems.ts';
import { INSTANCE_SECRETS_CONTEXT, SETTINGS_ROW_ID } from '../constants.ts';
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
import { lockInstanceSettings } from './lockInstanceSettings.ts';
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
    await lockInstanceSettings(tx);
    const [row] = await tx
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID))
      .for('update');
    const current = row ?? {
      value: JSON.stringify(operatorSettingsSchema.parse({})),
      secrets: null,
      revision: 0,
    };
    const stored = operatorSettingsSchema.safeParse(parseJson(current.value));
    if (!stored.success) return { status: 'unreadable' };
    if (current.revision !== change.revision) return { status: 'conflict' };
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
        ? current.secrets
        : change.email.settings === null
          ? null
          : newPassword === null || key === undefined
            ? current.secrets
            : encryptBound(
                JSON.stringify({ emailPassword: newPassword }),
                key,
                INSTANCE_SECRETS_CONTEXT,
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
      .insert(instanceSettings)
      .values({ id: SETTINGS_ROW_ID, ...saved })
      .onConflictDoUpdate({ target: instanceSettings.id, set: saved });
    return { status: 'ok' };
  });
}
