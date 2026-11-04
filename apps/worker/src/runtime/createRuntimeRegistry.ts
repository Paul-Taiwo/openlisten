import {
  effectiveConfig,
  loadPacks,
  schema,
  workspaceState,
  type RegionPack,
} from '@openlisten/core';
import { validRouteOutput } from '@openlisten/outputs';
import { eq } from 'drizzle-orm';

import {
  CLASSIFICATION_OFF_LOG,
  CLASSIFICATION_ON_LOG,
  KEYS_LOCKED_LOG,
  ADMIN_SETTINGS_INVALID,
  PACKS_UNAVAILABLE_LOG,
  REGISTRY_BUILD_ATTEMPTS,
  SETTINGS_UNREADABLE_LOG,
  WORKSPACE_LOAD_FAILED_LOG,
  WORKSPACE_PAUSED_LOG,
  WORKSPACE_SUSPENDED_LOG,
} from '../constants.ts';
import type {
  RegistryEntry,
  Runtime,
  RuntimeRegistry,
  RuntimeRegistryOptions,
  WorkspaceAdmission,
  WorkspaceTuple,
} from '../types.ts';
import { buildRuntime } from './buildRuntime.ts';
import { readWorkspaceTuple } from './readWorkspaceTuple.ts';

const { projects, sources, workspaces } = schema;

function tupleKey(tuple: WorkspaceTuple): string {
  return [
    tuple.plan,
    tuple.settings,
    tuple.adminSettings,
    tuple.networkRevision,
    tuple.routes,
  ].join(':');
}

function trim(map: Map<string, unknown>, limit: number) {
  const [oldest] = map.keys();
  if (map.size > limit && oldest !== undefined) map.delete(oldest);
}

export function createRuntimeRegistry(
  options: RuntimeRegistryOptions,
): RuntimeRegistry {
  const { db, env, logger, now, encryptionKey, maxWorkspaces } = options;
  const entries = new Map<string, RegistryEntry>();
  const building = new Map<string, Promise<RegistryEntry>>();
  const packSets = new Map<string, Promise<RegionPack[]>>();
  const announced = new Map<string, string>();
  let sequence = 0;

  const packsFor = (codes: string[]) => {
    const name = codes.join(',');
    const known = packSets.get(name);
    if (known !== undefined) return known;
    const loading = loadPacks(codes);
    loading.catch(() => {
      packSets.delete(name);
    });
    packSets.set(name, loading);
    trim(packSets, maxWorkspaces);
    return loading;
  };

  const announce = (
    workspaceId: string,
    admission: WorkspaceAdmission,
    key: string,
  ) => {
    const label =
      admission.kind === 'run'
        ? `run:${key}`
        : `${admission.kind}:${admission.reason}`;
    if (announced.get(workspaceId) === label) return;
    announced.delete(workspaceId);
    announced.set(workspaceId, label);
    trim(announced, maxWorkspaces);
    if (admission.kind === 'run') {
      const { runtime } = admission;
      logger.info(
        {
          workspaceId,
          classifier:
            runtime.jev?.classifier.model ??
            runtime.llm?.provider.model ??
            null,
          jev: runtime.jevStatus,
          llm: runtime.llmStatus,
        },
        runtime.jev === null && runtime.llm === null
          ? CLASSIFICATION_OFF_LOG
          : CLASSIFICATION_ON_LOG,
      );
      return;
    }
    if (admission.kind === 'skip') {
      if (admission.reason === 'paused')
        logger.info({ workspaceId }, WORKSPACE_PAUSED_LOG);
      else logger.warn({ workspaceId }, WORKSPACE_SUSPENDED_LOG);
      return;
    }
    const message = {
      locked: KEYS_LOCKED_LOG,
      'settings-unreadable': SETTINGS_UNREADABLE_LOG,
      'routes-unreadable': SETTINGS_UNREADABLE_LOG,
      invalid: SETTINGS_UNREADABLE_LOG,
      'admin-invalid': ADMIN_SETTINGS_INVALID,
      packs: PACKS_UNAVAILABLE_LOG,
      'no-classifier': CLASSIFICATION_OFF_LOG,
    }[admission.reason];
    logger.error({ workspaceId, reason: admission.reason }, message);
  };

  const build = async (
    workspaceId: string,
    tuple: WorkspaceTuple,
  ): Promise<WorkspaceAdmission> => {
    const state = await workspaceState(
      db,
      encryptionKey,
      workspaceId,
      validRouteOutput,
    );
    if (state === 'missing' || state === 'suspended')
      return { kind: 'skip', reason: state };
    if (state !== 'ready') return { kind: 'defer', workspaceId, reason: state };
    const effective = await effectiveConfig(db, env, workspaceId);
    if (effective.status === 'unreadable')
      return { kind: 'defer', workspaceId, reason: 'settings-unreadable' };
    if (effective.status !== 'ok')
      return { kind: 'defer', workspaceId, reason: effective.status };
    const packs = await packsFor(effective.config.REGION_PACKS).catch(
      (error: unknown) => {
        logger.error({ err: error, workspaceId }, PACKS_UNAVAILABLE_LOG);
        return null;
      },
    );
    if (packs === null) return { kind: 'defer', workspaceId, reason: 'packs' };
    return {
      kind: 'run',
      workspaceId,
      runtime: buildRuntime(
        db,
        effective.config,
        effective.limits,
        logger,
        packs,
        now,
        workspaceId,
        tuple.networkRevision,
      ),
    };
  };

  const store = (workspaceId: string, entry: RegistryEntry) => {
    const current = entries.get(workspaceId);
    if (current !== undefined && current.sequence > entry.sequence) return;
    entries.delete(workspaceId);
    if (entry.admission.kind !== 'run') return;
    entries.set(workspaceId, entry);
    trim(entries, maxWorkspaces);
  };

  const forWorkspace = async (
    workspaceId: string,
  ): Promise<WorkspaceAdmission> => {
    for (let attempt = 0; attempt < REGISTRY_BUILD_ATTEMPTS; attempt += 1) {
      const tuple = await readWorkspaceTuple(db, workspaceId);
      if (tuple === null) return { kind: 'skip', reason: 'missing' };
      if (tuple.status !== 'active' || tuple.paused) {
        const skipped: WorkspaceAdmission = {
          kind: 'skip',
          reason: tuple.status === 'active' ? 'paused' : 'suspended',
        };
        announce(workspaceId, skipped, '');
        return skipped;
      }
      const key = tupleKey(tuple);
      const cached = entries.get(workspaceId);
      if (cached?.key === key) {
        entries.delete(workspaceId);
        entries.set(workspaceId, cached);
        return cached.admission;
      }
      const flightKey = `${workspaceId}|${key}`;
      const flight =
        building.get(flightKey) ??
        (() => {
          sequence += 1;
          const started = sequence;
          const next = build(workspaceId, tuple)
            .then((admission) => ({ key, sequence: started, admission }))
            .finally(() => {
              building.delete(flightKey);
            });
          building.set(flightKey, next);
          return next;
        })();
      const entry = await flight;
      const after = await readWorkspaceTuple(db, workspaceId);
      if (after?.status !== 'active' || after.paused || tupleKey(after) !== key)
        continue;
      store(workspaceId, entry);
      announce(workspaceId, entry.admission, key);
      return entry.admission;
    }
    throw new Error(
      `The settings of workspace ${workspaceId} kept changing while loading; the job will retry`,
    );
  };

  return {
    forWorkspace,
    async forProject(projectId) {
      const [row] = await db
        .select({ workspaceId: projects.workspaceId })
        .from(projects)
        .where(eq(projects.id, projectId));
      return row === undefined
        ? { kind: 'skip', reason: 'missing' }
        : forWorkspace(row.workspaceId);
    },
    async forSource(sourceId) {
      const [row] = await db
        .select({ workspaceId: projects.workspaceId })
        .from(sources)
        .innerJoin(projects, eq(projects.id, sources.projectId))
        .where(eq(sources.id, sourceId));
      return row === undefined
        ? { kind: 'skip', reason: 'missing' }
        : forWorkspace(row.workspaceId);
    },
    async ready() {
      const rows = await db
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.status, 'active'));
      const ready: Runtime[] = [];
      for (const { id } of rows) {
        const admission = await forWorkspace(id).catch((error: unknown) => {
          logger.error(
            { err: error, workspaceId: id },
            WORKSPACE_LOAD_FAILED_LOG,
          );
          return null;
        });
        if (admission?.kind === 'run') ready.push(admission.runtime);
      }
      return ready;
    },
  };
}
