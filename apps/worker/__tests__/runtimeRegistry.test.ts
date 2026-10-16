import { randomBytes, randomUUID } from 'node:crypto';

import {
  DEFAULT_WORKSPACE_ID,
  LEGACY_SETTINGS_PROVENANCE,
  SETTINGS_ROW_ID,
  createDb,
  createLogger,
  encryptSecret,
  runMigrations,
  schema,
  writeSettings,
  type Db,
  type TestDatabase,
} from '@openlisten/core';
import {
  createTestDatabase,
  initializeSettings,
  testEnv,
} from '@openlisten/core/testing';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { REGISTRY_MAX_WORKSPACES } from '../src/constants.ts';
import { createRuntimeRegistry } from '../src/runtime/createRuntimeRegistry.ts';
import type {
  DeferReason,
  RuntimeRegistry,
  WorkspaceAdmission,
} from '../src/types.ts';

const { mockLoadPacks } = vi.hoisted(() => ({ mockLoadPacks: vi.fn() }));

vi.mock('@openlisten/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@openlisten/core')>();
  mockLoadPacks.mockImplementation(core.loadPacks);
  return { ...core, loadPacks: mockLoadPacks };
});

const KEY = randomBytes(32).toString('base64');
const SMALL_BOUND = 3;
const env = { ...testEnv(), ENCRYPTION_KEY: KEY };
const allow = { authorize: () => Promise.resolve(true) };
const silent = createLogger({ name: 'test', level: 'silent' });
const { instanceSettings, projects, routes, sources, workspaceSettings } =
  schema;
let testDb: TestDatabase;
let db: Db;
let registry: RuntimeRegistry;

function registryFor(
  encryptionKey: string | undefined,
  maxWorkspaces = REGISTRY_MAX_WORKSPACES,
) {
  return createRuntimeRegistry({
    db,
    env: { ...env, ENCRYPTION_KEY: encryptionKey },
    logger: silent,
    now: () => new Date(),
    encryptionKey,
    maxWorkspaces,
  });
}

function runtimeOf(admission: WorkspaceAdmission) {
  if (admission.kind !== 'run') throw new Error(admission.kind);
  return admission.runtime;
}

async function workspace(name: string) {
  const [row] = await db
    .insert(schema.workspaces)
    .values({ name })
    .returning({ id: schema.workspaces.id });
  if (row === undefined) throw new Error('no workspace');
  return row.id;
}

async function project(workspaceId: string) {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId, name: `Project ${randomUUID()}`, description: 'd' })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('no project');
  return row.id;
}

async function save(workspaceId: string, values: Record<string, string>) {
  const [row] = await db
    .select({ revision: workspaceSettings.revision })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  expect(
    await writeSettings(
      db,
      env,
      workspaceId,
      { set: values, clear: [], revision: row?.revision ?? 0 },
      new Date(),
      allow,
    ),
  ).toBe('ok');
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  await initializeSettings(db);
});

beforeEach(() => {
  registry = registryFor(KEY);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('runtime registry', () => {
  it('gives each workspace its own runtime and settings', async () => {
    const other = await workspace('Ledgerly');
    await save(DEFAULT_WORKSPACE_ID, { LLM_MODEL: 'model-zuripay' });
    await save(other, { LLM_MODEL: 'model-ledgerly' });
    const own = runtimeOf(await registry.forWorkspace(DEFAULT_WORKSPACE_ID));
    const theirs = runtimeOf(await registry.forWorkspace(other));
    expect(own.workspaceId).toBe(DEFAULT_WORKSPACE_ID);
    expect(theirs.workspaceId).toBe(other);
    expect(own.config.LLM_MODEL).toBe('model-zuripay');
    expect(theirs.config.LLM_MODEL).toBe('model-ledgerly');
  });

  it('resolves a source or project to its own workspace, never another one', async () => {
    const other = await workspace('Ledgerly');
    const theirs = await project(other);
    const [source] = await db
      .insert(sources)
      .values({ projectId: theirs, type: 'hn', pollIntervalMinutes: 30 })
      .returning({ id: sources.id });
    if (source === undefined) throw new Error('no source');
    expect(runtimeOf(await registry.forSource(source.id)).workspaceId).toBe(
      other,
    );
    expect(runtimeOf(await registry.forProject(theirs)).workspaceId).toBe(
      other,
    );
    expect(await registry.forProject(randomUUID())).toEqual({
      kind: 'skip',
      reason: 'missing',
    });
  });

  it('reuses a runtime until its own revisions change, sharing one build', async () => {
    const other = await workspace('Ledgerly');
    const [first, again] = await Promise.all([
      registry.forWorkspace(DEFAULT_WORKSPACE_ID),
      registry.forWorkspace(DEFAULT_WORKSPACE_ID),
    ]);
    const own = runtimeOf(first);
    expect(runtimeOf(again)).toBe(own);
    const theirs = runtimeOf(await registry.forWorkspace(other));

    await save(DEFAULT_WORKSPACE_ID, { LLM_MODEL: 'changed' });
    const afterSettings = runtimeOf(
      await registry.forWorkspace(DEFAULT_WORKSPACE_ID),
    );
    expect(afterSettings).not.toBe(own);
    expect(runtimeOf(await registry.forWorkspace(other))).toBe(theirs);

    await db
      .update(schema.workspaces)
      .set({ networkPolicyRevision: 7 })
      .where(eq(schema.workspaces.id, other));
    const afterNetwork = runtimeOf(await registry.forWorkspace(other));
    expect(afterNetwork).not.toBe(theirs);
    expect(afterNetwork.networkRevision).toBe(7);
    expect(runtimeOf(await registry.forWorkspace(DEFAULT_WORKSPACE_ID))).toBe(
      afterSettings,
    );

    const [operator] = await db
      .select({ revision: instanceSettings.revision })
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
    await db
      .update(instanceSettings)
      .set({ revision: (operator?.revision ?? 0) + 1 })
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
    expect(
      runtimeOf(await registry.forWorkspace(DEFAULT_WORKSPACE_ID)),
    ).not.toBe(afterSettings);
    expect(runtimeOf(await registry.forWorkspace(other))).not.toBe(
      afterNetwork,
    );
  });

  it('skips a suspended workspace on every use, cached or not, until it is active again', async () => {
    const other = await workspace('Ledgerly');
    runtimeOf(await registry.forWorkspace(other));
    await db
      .update(schema.workspaces)
      .set({ status: 'suspended' })
      .where(eq(schema.workspaces.id, other));
    expect(await registry.forWorkspace(other)).toEqual({
      kind: 'skip',
      reason: 'suspended',
    });
    expect(
      (await registry.ready()).map((runtime) => runtime.workspaceId),
    ).not.toContain(other);
    await db
      .update(schema.workspaces)
      .set({ status: 'active' })
      .where(eq(schema.workspaces.id, other));
    expect(runtimeOf(await registry.forWorkspace(other)).workspaceId).toBe(
      other,
    );
  });

  it('defers a locked, unreadable or route-damaged workspace while the others keep running', async () => {
    const locked = await workspace('Locked');
    const damaged = await workspace('Damaged');
    const routed = await workspace('Routed');
    await save(locked, { GITHUB_TOKEN: 'invented-token' });
    await db.insert(workspaceSettings).values({
      workspaceId: damaged,
      value: 'v2.broken.value.here',
      revision: 1,
      updatedAt: new Date(),
    });
    await db.insert(routes).values({
      projectId: await project(routed),
      match: {},
      outputType: 'slack',
      outputConfig: encryptSecret(
        JSON.stringify({ kind: 'slack', webhookUrl: 'https://x.test' }),
        randomBytes(32).toString('base64'),
      ),
    });
    const keyless = registryFor(undefined);
    expect(await keyless.forWorkspace(locked)).toMatchObject({
      kind: 'defer',
      reason: 'locked',
    });
    expect(await registry.forWorkspace(damaged)).toMatchObject({
      kind: 'defer',
      reason: 'settings-unreadable',
    });
    expect(await registry.forWorkspace(routed)).toMatchObject({
      kind: 'defer',
      reason: 'routes-unreadable',
    });
    const ready = (await registry.ready()).map(
      (runtime) => runtime.workspaceId,
    );
    expect(ready).toContain(DEFAULT_WORKSPACE_ID);
    expect(ready).not.toContain(damaged);
    expect(ready).not.toContain(routed);
  });

  it('re-binds legacy settings the first time it builds that workspace', async () => {
    const legacy = await workspace('Legacy');
    await db.insert(workspaceSettings).values({
      workspaceId: legacy,
      value: encryptSecret(JSON.stringify({ GITHUB_TOKEN: 'gh-legacy' }), KEY),
      revision: 3,
      updatedAt: new Date('2026-09-01T08:00:00Z'),
      legacyContext: LEGACY_SETTINGS_PROVENANCE,
    });
    const runtime = runtimeOf(await registry.forWorkspace(legacy));
    expect(runtime.config.GITHUB_TOKEN).toBe('gh-legacy');
  });

  it('defers every workspace before the settings import', async () => {
    const fresh = await createTestDatabase();
    await runMigrations(fresh.url);
    const freshDb = createDb(fresh.url);
    try {
      const before = createRuntimeRegistry({
        db: freshDb,
        env,
        logger: silent,
        now: () => new Date(),
        encryptionKey: KEY,
        maxWorkspaces: REGISTRY_MAX_WORKSPACES,
      });
      expect(await before.forWorkspace(DEFAULT_WORKSPACE_ID)).toMatchObject({
        kind: 'defer',
        reason: 'import-required',
      });
    } finally {
      await freshDb.$client.end();
      await fresh.drop();
    }
  });
});

describe('runtime registry cache health', () => {
  async function settingsRow(workspaceId: string) {
    const [row] = await db
      .select()
      .from(workspaceSettings)
      .where(eq(workspaceSettings.workspaceId, workspaceId));
    if (row === undefined) throw new Error('no settings');
    return row;
  }

  async function operatorRow() {
    const [row] = await db
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
    if (row === undefined) throw new Error('no operator settings');
    return row;
  }

  it('retries a workspace whose packs failed to load, with no revision change', async () => {
    const other = await workspace('Ledgerly');
    mockLoadPacks.mockRejectedValueOnce(new Error('pack read failed'));
    expect(await registry.forWorkspace(DEFAULT_WORKSPACE_ID)).toMatchObject({
      kind: 'defer',
      reason: 'packs',
    });
    expect(runtimeOf(await registry.forWorkspace(other)).workspaceId).toBe(
      other,
    );
    expect(
      runtimeOf(await registry.forWorkspace(DEFAULT_WORKSPACE_ID)).workspaceId,
    ).toBe(DEFAULT_WORKSPACE_ID);
  });

  it('defers a warm workspace whose stored settings are damaged in place, and recovers on repair', async () => {
    const own = await workspace('Zuripay');
    await save(own, { GITHUB_TOKEN: 'invented-token', LLM_MODEL: 'model-a' });
    const warm = runtimeOf(await registry.forWorkspace(own));
    const saved = await settingsRow(own);
    const damages = [
      { value: 'v3.broken.value.here' },
      { options: { LLM_MODEL: 7 } },
      { legacyContext: 'invented-context' },
    ];
    for (const damage of damages) {
      await db
        .update(workspaceSettings)
        .set(damage)
        .where(eq(workspaceSettings.workspaceId, own));
      expect(await registry.forWorkspace(own)).toMatchObject({
        kind: 'defer',
        reason: 'settings-unreadable',
      });
      await db
        .update(workspaceSettings)
        .set({
          value: saved.value,
          options: saved.options,
          legacyContext: saved.legacyContext,
        })
        .where(eq(workspaceSettings.workspaceId, own));
      const repaired = runtimeOf(await registry.forWorkspace(own));
      expect(repaired).not.toBe(warm);
      expect(repaired.config.GITHUB_TOKEN).toBe('invented-token');
    }
  });

  it('defers every warm workspace while operator settings are damaged or not imported, and recovers on repair', async () => {
    const other = await workspace('Ledgerly');
    runtimeOf(await registry.forWorkspace(DEFAULT_WORKSPACE_ID));
    runtimeOf(await registry.forWorkspace(other));
    const saved = await operatorRow();
    const damages: [
      Partial<typeof instanceSettings.$inferInsert>,
      DeferReason,
    ][] = [
      [{ value: '{"broken"' }, 'operator-invalid'],
      [{ envImportedAt: null }, 'import-required'],
    ];
    for (const [damage, reason] of damages) {
      await db
        .update(instanceSettings)
        .set(damage)
        .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
      for (const id of [DEFAULT_WORKSPACE_ID, other])
        expect(await registry.forWorkspace(id)).toMatchObject({
          kind: 'defer',
          reason,
        });
      expect(await registry.ready()).toEqual([]);
      await db
        .update(instanceSettings)
        .set({ value: saved.value, envImportedAt: saved.envImportedAt })
        .where(eq(instanceSettings.id, SETTINGS_ROW_ID));
      expect(runtimeOf(await registry.forWorkspace(other)).workspaceId).toBe(
        other,
      );
    }
  });

  it('evicts the least recently used workspace past the bound and rebuilds it on its next use', async () => {
    const small = registryFor(KEY, SMALL_BOUND);
    const rows = await db
      .insert(schema.workspaces)
      .values(
        [...Array(SMALL_BOUND).keys()].map((index) => ({
          name: `Bulk ${String(index)}`,
        })),
      )
      .returning({ id: schema.workspaces.id });
    const first = runtimeOf(await small.forWorkspace(DEFAULT_WORKSPACE_ID));
    for (const { id } of rows) runtimeOf(await small.forWorkspace(id));
    const [newest] = rows.slice(-1);
    if (newest === undefined) throw new Error('no workspaces');
    const kept = runtimeOf(await small.forWorkspace(newest.id));
    expect(runtimeOf(await small.forWorkspace(newest.id))).toBe(kept);
    expect(runtimeOf(await small.forWorkspace(DEFAULT_WORKSPACE_ID))).not.toBe(
      first,
    );
  });
});
