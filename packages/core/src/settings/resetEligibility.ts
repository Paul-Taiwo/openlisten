import { eq } from 'drizzle-orm';

import { LEGACY_SETTINGS_PROVENANCE } from '../constants.ts';
import { workspaceSettings } from '../db/schema.ts';
import { workspaceOptionsSchema } from '../schemas.ts';
import type { Db, DbTransaction, ResetEligibility } from '../types.ts';
import { invalidSettings } from './invalidSettings.ts';
import { openLegacySettings } from './openLegacySettings.ts';
import { openSecrets } from './openSecrets.ts';

export async function resetEligibility(
  db: Db | DbTransaction,
  key: string,
  workspaceId: string,
): Promise<ResetEligibility> {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  if (row === undefined) return { status: 'missing' };
  const eligible: ResetEligibility = {
    status: 'eligible',
    revision: row.revision,
  };
  if (row.legacyContext !== null)
    return row.legacyContext === LEGACY_SETTINGS_PROVENANCE &&
      openLegacySettings(row.value, key) !== null
      ? { status: 'legacy' }
      : eligible;
  const secrets = openSecrets(row.value, key, workspaceId);
  const options = workspaceOptionsSchema.safeParse(row.options);
  if (secrets === null || !options.success) return eligible;
  return invalidSettings({ ...options.data, ...secrets }).length > 0
    ? eligible
    : { status: 'healthy' };
}
