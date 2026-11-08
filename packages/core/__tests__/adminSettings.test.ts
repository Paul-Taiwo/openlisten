import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_WORKSPACE_ID, SETTINGS_ROW_ID } from '../src/constants.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  adminSettings,
  projects,
  sources,
  workspaceSettings,
} from '../src/db/schema.ts';
import { packCodes } from '../src/packs/packCodes.ts';
import { adminLimitsSchema, adminSettingsSchema } from '../src/schemas.ts';
import { adminConfig } from '../src/settings/adminConfig.ts';
import { effectiveConfig } from '../src/settings/effectiveConfig.ts';
import { limitImpact } from '../src/settings/limitImpact.ts';
import { readAdminSettings } from '../src/settings/readAdminSettings.ts';
import { writeAdminSettings } from '../src/settings/writeAdminSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { Db, AdminChange, TestDatabase } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const env = testEnv({ ENCRYPTION_KEY: KEY });
const NOW = new Date('2026-10-16T09:00:00Z');
const allow = () => Promise.resolve(true);
const EMAIL = {
  host: 'smtp.invented.test',
  port: 587,
  from: 'ops@invented.test',
};
let testDb: TestDatabase;
let db: Db;

function change(overrides: Partial<AdminChange>): AdminChange {
  return {
    revision: 1,
    set: {},
    clear: [],
    limits: {},
    clearLimits: [],
    email: null,
    plans: null,
    signup: null,
    ...overrides,
  };
}

const OVERLAP_WAIT_MS = 500;

async function row() {
  const [found] = await db
    .select()
    .from(adminSettings)
    .where(eq(adminSettings.id, SETTINGS_ROW_ID));
  if (found === undefined) throw new Error('no admin settings row');
  return found;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

beforeEach(async () => {
  await db.delete(adminSettings);
  await db.delete(workspaceSettings);
  await db.delete(projects);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('admin plan settings', () => {
  it('saves free plan limits and sign-up, and keeps them through other saves', async () => {
    const before = await readAdminSettings(db);
    const revision = before.status === 'ok' ? before.revision : 0;
    expect(
      await writeAdminSettings(
        db,
        env,
        change({
          revision,
          plans: { free: { maxKeywords: 20 } },
          signup: { open: true, maxWorkspaces: 5 },
        }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    expect(
      await writeAdminSettings(
        db,
        env,
        change({
          revision: revision + 1,
          limits: { BRIEF_MAX_MENTIONS_LIMIT: 9 },
        }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    const after = await readAdminSettings(db);
    if (after.status !== 'ok') throw new Error(after.status);
    expect(after.settings.plans).toEqual({ free: { maxKeywords: 20 } });
    expect(after.settings.signup).toEqual({ open: true, maxWorkspaces: 5 });
  });

  it('rejects an out-of-range plan limit', async () => {
    const before = await readAdminSettings(db);
    const revision = before.status === 'ok' ? before.revision : 0;
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ revision, plans: { free: { maxProjects: 0 } } }),
        NOW,
        allow,
      ),
    ).toMatchObject({ status: 'invalid' });
  });
});

describe('writeAdminSettings', () => {
  it('reads default settings on a fresh install with no row', async () => {
    expect(await readAdminSettings(db)).toEqual({
      status: 'ok',
      settings: adminSettingsSchema.parse({}),
      revision: 0,
      emailPasswordSaved: false,
    });
  });

  it('creates the row on the first save and refuses a stale revision, writing nothing', async () => {
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ revision: 0, set: { X_MAX_RESULTS: '50' } }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    const before = await row();
    expect(before.revision).toBe(1);

    expect(
      await writeAdminSettings(
        db,
        env,
        change({ revision: 0, set: { X_MAX_RESULTS: '60' } }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'conflict' });
    expect(await row()).toEqual(before);
  });

  it('lets only one of two concurrent first saves win', async () => {
    let arrived = 0;
    const meet = async () => {
      arrived += 1;
      const deadline = Date.now() + OVERLAP_WAIT_MS;
      while (arrived < 2 && Date.now() < deadline) await sleep(10);
      return true;
    };
    const results = await Promise.all(
      ['50', '60'].map((value) =>
        writeAdminSettings(
          db,
          env,
          change({ revision: 0, set: { X_MAX_RESULTS: value } }),
          NOW,
          meet,
        ),
      ),
    );

    expect(results.map((result) => result.status).sort()).toEqual([
      'conflict',
      'ok',
    ]);
    const saved = await row();
    expect(saved.revision).toBe(1);
    const winner = results[0]?.status === 'ok' ? '50' : '60';
    expect(JSON.parse(saved.value)).toMatchObject({
      values: { X_MAX_RESULTS: winner },
    });
  });

  it('asks for the password before validating, and names invalid keys without writing', async () => {
    await initializeSettings(db, env);
    const before = await row();
    let asked = 0;
    const refuse = () => {
      asked += 1;
      return Promise.resolve(false);
    };
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ set: { OUTPUT_REQUEST_TIMEOUT_MS: 'soon' } }),
        NOW,
        refuse,
      ),
    ).toEqual({ status: 'password' });
    expect(asked).toBe(1);
    expect(
      await writeAdminSettings(
        db,
        env,
        change({
          set: { OUTPUT_REQUEST_TIMEOUT_MS: 'soon' },
          limits: { X_MONTHLY_CAP_MAX_USD: -1 },
        }),
        NOW,
        allow,
      ),
    ).toEqual({
      status: 'invalid',
      keys: ['X_MONTHLY_CAP_MAX_USD'],
    });
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ set: { OUTPUT_REQUEST_TIMEOUT_MS: 'soon' } }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'invalid', keys: ['OUTPUT_REQUEST_TIMEOUT_MS'] });
    expect(await row()).toEqual(before);
  });

  it('saves values and limits, keeps others, and does not bump an unchanged save', async () => {
    await initializeSettings(db, env);
    expect(
      await writeAdminSettings(
        db,
        env,
        change({
          set: { X_MAX_RESULTS: '50', X_PRICE_PER_POST_READ: '0' },
          limits: { X_MONTHLY_CAP_MAX_USD: 40 },
        }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ revision: 2, clear: ['X_MAX_RESULTS'] }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ revision: 3, set: { X_PRICE_PER_POST_READ: '0' } }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    const saved = await row();
    expect(saved.revision).toBe(3);
    expect(JSON.parse(saved.value)).toEqual({
      values: { X_PRICE_PER_POST_READ: '0' },
      limits: { X_MONTHLY_CAP_MAX_USD: 40 },
      plans: {},
      signup: {},
    });
  });

  it('seals the system email password, keeps it on a blank save, and clears it with the settings', async () => {
    await initializeSettings(db, env);
    await writeAdminSettings(
      db,
      env,
      change({
        email: { settings: EMAIL, password: 'invented-smtp-password' },
      }),
      NOW,
      allow,
    );
    const sealed = await row();
    expect(sealed.value).not.toContain('invented-smtp-password');
    expect(sealed.secrets).not.toContain('invented-smtp-password');
    expect(sealed.secrets).not.toBeNull();
    await writeAdminSettings(
      db,
      env,
      change({
        revision: 2,
        email: {
          settings: { ...EMAIL, from: 'alerts@invented.test' },
          password: null,
        },
      }),
      NOW,
      allow,
    );
    const kept = await row();
    expect(kept.secrets).toBe(sealed.secrets);
    expect(await readAdminSettings(db)).toMatchObject({
      status: 'ok',
      emailPasswordSaved: true,
      settings: { email: { ...EMAIL, from: 'alerts@invented.test' } },
    });
    await writeAdminSettings(
      db,
      env,
      change({ revision: 3, email: { settings: null, password: null } }),
      NOW,
      allow,
    );
    expect(await readAdminSettings(db)).toMatchObject({
      status: 'ok',
      emailPasswordSaved: false,
    });
    expect(
      await writeAdminSettings(
        db,
        testEnv(),
        change({ revision: 4, email: { settings: EMAIL, password: 'x' } }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'no-key' });
  });

  it('asks for the system email password again before a saved one goes to a different server', async () => {
    await initializeSettings(db, env);
    await writeAdminSettings(
      db,
      env,
      change({
        email: { settings: EMAIL, password: 'invented-smtp-password' },
      }),
      NOW,
      allow,
    );
    const saved = await row();
    for (const settings of [
      { ...EMAIL, host: 'smtp.other.test' },
      { ...EMAIL, port: 465 },
      { ...EMAIL, user: 'other@other.test' },
    ])
      expect(
        await writeAdminSettings(
          db,
          env,
          change({ revision: 2, email: { settings, password: null } }),
          NOW,
          allow,
        ),
      ).toEqual({ status: 'smtp-password' });
    expect(await row()).toEqual(saved);
    expect(
      await writeAdminSettings(
        db,
        env,
        change({
          revision: 2,
          email: {
            settings: { ...EMAIL, host: 'smtp.other.test' },
            password: 'invented-other-password',
          },
        }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'ok' });
    expect(await readAdminSettings(db)).toMatchObject({
      emailPasswordSaved: true,
      settings: { email: { ...EMAIL, host: 'smtp.other.test' } },
    });
  });

  it('never replaces corrupt stored settings', async () => {
    await initializeSettings(db, env);
    await db.update(adminSettings).set({ value: 'not json' });
    expect(
      await writeAdminSettings(
        db,
        env,
        change({ set: { X_MAX_RESULTS: '50' } }),
        NOW,
        allow,
      ),
    ).toEqual({ status: 'unreadable' });
    expect((await row()).value).toBe('not json');
  });
});

describe('limitImpact', () => {
  it('counts workspaces, projects and sources a lower limit restricts, and workspaces losing their model', async () => {
    await initializeSettings(db, env);
    await db
      .update(workspaceSettings)
      .set({ options: { X_MONTHLY_CAP_USD: '50' } })
      .where(eq(workspaceSettings.workspaceId, DEFAULT_WORKSPACE_ID));
    const [project] = await db
      .insert(projects)
      .values({
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: 'p',
        description: 'd',
        llmBudgetUsd: 50,
      })
      .returning({ id: projects.id });
    if (project === undefined) throw new Error('no project');
    await db.insert(sources).values([
      { projectId: project.id, type: 'hn', pollIntervalMinutes: 6 },
      { projectId: project.id, type: 'rss', pollIntervalMinutes: null },
    ]);
    const defaults = adminLimitsSchema.parse({});
    expect(await limitImpact(db, env, {}, defaults)).toEqual({
      workspaces: 0,
      projects: 0,
      sources: 0,
      unavailableModels: 0,
    });
    expect(
      await limitImpact(
        db,
        env,
        {},
        {
          ...defaults,
          X_MONTHLY_CAP_MAX_USD: 20,
          LLM_MONTHLY_BUDGET_MAX_USD: 20,
          POLL_INTERVAL_FLOOR_MINUTES: 10,
          JEV_MODELS: ['jev-9.9.9'],
        },
      ),
    ).toEqual({ workspaces: 1, projects: 1, sources: 1, unavailableModels: 1 });
  });
});

describe('region packs', () => {
  const packsIn = async (workspaceId = DEFAULT_WORKSPACE_ID) => {
    const admin = await adminConfig(db, env);
    const effective = await effectiveConfig(db, env, workspaceId);
    if (admin.status !== 'ok' || effective.status !== 'ok')
      throw new Error('config not ok');
    return [admin.config.REGION_PACKS, effective.config.REGION_PACKS];
  };

  it('turns on every installed pack until a super admin saves a choice', async () => {
    await initializeSettings(db, env);
    const installed = await packCodes();
    expect(installed).toContain('ng');
    expect(await packsIn()).toEqual([installed, installed]);
  });

  it('keeps a saved choice, including none', async () => {
    await initializeSettings(db, env, { REGION_PACKS: '' });
    expect(await packsIn()).toEqual([[], []]);
  });
});
