import { eq } from 'drizzle-orm';

import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import {
  BOUND_SECRET_VERSION,
  ENCRYPTED_SECRET_VERSION,
  LEGACY_SETTINGS_CONTEXT,
  LEGACY_SETTINGS_PROVENANCE,
} from '../constants.ts';
import { decryptBound } from '../crypto/decryptBound.ts';
import { decryptSecret } from '../crypto/decryptSecret.ts';
import { encryptBound } from '../crypto/encryptBound.ts';
import { routeContext } from '../crypto/routeContext.ts';
import { projects, routes, workspaceSettings } from '../db/schema.ts';
import { settingsValuesSchema } from '../schemas.ts';
import type {
  Db,
  DbTransaction,
  RouteValidator,
  SettingsValues,
  WorkspaceRebind,
} from '../types.ts';
import { lockSettings } from './lockSettings.ts';
import { sealSettings } from './sealSettings.ts';

function envelopeVersion(value: string): string | undefined {
  return value.split('.')[0];
}

function openLegacySettings(value: string, key: string): SettingsValues | null {
  try {
    const version = envelopeVersion(value);
    const plaintext =
      version === ENCRYPTED_SECRET_VERSION
        ? decryptSecret(value, key)
        : version === BOUND_SECRET_VERSION
          ? decryptBound(value, key, LEGACY_SETTINGS_CONTEXT)
          : null;
    if (plaintext === null) return null;
    const parsed = settingsValuesSchema.safeParse(JSON.parse(plaintext));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function openLegacyRoute(
  value: string,
  key: string,
  validRoute: RouteValidator,
): string | null {
  try {
    const plaintext = decryptSecret(value, key);
    return validRoute(JSON.parse(plaintext)) ? plaintext : null;
  } catch {
    return null;
  }
}

async function rebindSettings(
  tx: DbTransaction,
  key: string,
  workspaceId: string,
): Promise<WorkspaceRebind> {
  const [row] = await tx
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId))
    .for('update');
  if (row === undefined || row.legacyContext === null) return 'ok';
  if (row.legacyContext !== LEGACY_SETTINGS_PROVENANCE) return 'unreadable';
  const values = openLegacySettings(row.value, key);
  if (values === null) return 'unreadable';
  await tx
    .update(workspaceSettings)
    .set({ value: sealSettings(values, key, workspaceId), legacyContext: null })
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  return 'ok';
}

async function rebindRoutes(
  tx: DbTransaction,
  key: string,
  workspaceId: string,
  validRoute: RouteValidator,
): Promise<WorkspaceRebind> {
  const rows = await tx
    .select({ id: routes.id, outputConfig: routes.outputConfig })
    .from(routes)
    .innerJoin(projects, eq(projects.id, routes.projectId))
    .where(eq(projects.workspaceId, workspaceId))
    .for('update', { of: routes });
  let outcome: WorkspaceRebind = 'ok';
  for (const route of rows) {
    const version = envelopeVersion(route.outputConfig);
    if (version === BOUND_SECRET_VERSION) continue;
    const plaintext =
      version === ENCRYPTED_SECRET_VERSION
        ? openLegacyRoute(route.outputConfig, key, validRoute)
        : null;
    if (plaintext === null) {
      outcome = 'unreadable';
      continue;
    }
    await tx
      .update(routes)
      .set({
        outputConfig: encryptBound(
          plaintext,
          key,
          routeContext(workspaceId, route.id),
        ),
      })
      .where(eq(routes.id, route.id));
  }
  return outcome;
}

export async function rebindWorkspace(
  db: Db,
  env: NodeJS.ProcessEnv,
  workspaceId: string,
  validRoute: RouteValidator,
): Promise<WorkspaceRebind> {
  const key = loadBootstrapConfig(env).ENCRYPTION_KEY;
  if (key === undefined) return 'no-key';
  return db.transaction(async (tx) => {
    await lockSettings(tx, workspaceId);
    const settings = await rebindSettings(tx, key, workspaceId);
    const bound = await rebindRoutes(tx, key, workspaceId, validRoute);
    return settings === 'ok' ? bound : settings;
  });
}
