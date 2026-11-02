import { randomBytes } from 'node:crypto';

import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import {
  projects,
  securityEvents,
  sources,
  workspaceSettings,
  workspaces,
} from '../src/db/schema.ts';
import { effectiveConfig } from '../src/settings/effectiveConfig.ts';
import { readSettings } from '../src/settings/readSettings.ts';
import { resetSettings } from '../src/settings/resetSettings.ts';
import { sealSettings } from '../src/settings/sealSettings.ts';
import { writeSettings } from '../src/settings/writeSettings.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { initializeSettings } from '../src/testing/initializeSettings.ts';
import { testEnv } from '../src/testing/testEnv.ts';
import type { Db, SettingsChange, TestDatabase } from '../src/types.ts';

const KEY = randomBytes(32).toString('base64');
const OTHER_KEY = randomBytes(32).toString('base64');
const NOW = new Date('2026-10-29T12:00:00Z');
const ENV = testEnv({ ENCRYPTION_KEY: KEY });
let scratch: TestDatabase;
let db: Db;
let a: string;
let b: string;
let dispose = () => Promise.resolve();

beforeAll(async () => {
  scratch = await createTestDatabase();
  dispose = scratch.drop;
  await runMigrations(scratch.url);
  db = createDb(scratch.url);
  dispose = async () => {
    try {
      await db.$client.end();
    } finally {
      await scratch.drop();
    }
  };
  await initializeSettings(db, ENV);
  const inserted = await db
    .insert(workspaces)
    .values([{ name: 'Workspace A' }, { name: 'Workspace B' }])
    .returning({ id: workspaces.id });
  const [first, second] = inserted;
  if (first === undefined || second === undefined)
    throw new Error('Workspace fixtures missing');
  a = first.id;
  b = second.id;
});

beforeEach(async () => {
  await db.delete(projects);
  await db.delete(workspaceSettings);
  await db.delete(securityEvents);
  await db.insert(workspaceSettings).values(
    [a, b].map((workspaceId) => ({
      workspaceId,
      value: sealSettings(
        {
          X_BEARER_TOKEN: `invented-x-${workspaceId}`,
          GITHUB_TOKEN: `invented-github-${workspaceId}`,
        },
        KEY,
        workspaceId,
      ),
      options: {},
      revision: 1,
      updatedAt: NOW,
    })),
  );
  for (const workspaceId of [a, b]) {
    for (const index of [0, 1]) {
      const [project] = await db
        .insert(projects)
        .values({
          workspaceId,
          name: `P${String(index)}`,
          description: 'Fixture',
        })
        .returning({ id: projects.id });
      if (project === undefined) throw new Error('Project fixture missing');
      await db.insert(sources).values([
        {
          projectId: project.id,
          type: 'x',
          enabled: true,
          cursor: `x-cursor-${workspaceId}-${String(index)}`,
        },
        {
          projectId: project.id,
          type: 'hn',
          enabled: true,
          cursor: `hn-cursor-${workspaceId}-${String(index)}`,
        },
      ]);
    }
  }
});

afterAll(async () => {
  await dispose();
});

async function settingsRow(workspaceId: string) {
  const [row] = await db
    .select()
    .from(workspaceSettings)
    .where(eq(workspaceSettings.workspaceId, workspaceId));
  if (row === undefined) throw new Error('Settings fixture missing');
  return row;
}

async function sourceRows(workspaceId: string) {
  return db
    .select({ source: sources })
    .from(sources)
    .innerJoin(projects, eq(projects.id, sources.projectId))
    .where(eq(projects.workspaceId, workspaceId))
    .orderBy(asc(sources.id));
}

async function save(workspaceId: string, change: Partial<SettingsChange>) {
  const row = await settingsRow(workspaceId);
  return writeSettings(
    db,
    ENV,
    workspaceId,
    { revision: row.revision, set: {}, clear: [], ...change },
    NOW,
    { authorize: () => Promise.resolve(true) },
  );
}

describe('real-row workspace settings boundaries', () => {
  it('clears only A’s X credentials and sources while preserving both workspaces’ cursors', async () => {
    const peer = await settingsRow(b);
    const peerSources = await sourceRows(b);
    const ownSources = await sourceRows(a);
    expect(await save(a, { clear: ['X_BEARER_TOKEN'] })).toBe('ok');
    expect(await settingsRow(b)).toEqual(peer);
    expect(await sourceRows(b)).toEqual(peerSources);
    expect(await sourceRows(a)).toEqual(
      ownSources.map(({ source }) => ({
        source: source.type === 'x' ? { ...source, enabled: false } : source,
      })),
    );
    const own = await readSettings(db, KEY, a);
    expect(own.status).toBe('ok');
    if (own.status !== 'ok') throw new Error('Own settings unreadable');
    expect(own.secrets.X_BEARER_TOKEN).toBeUndefined();
    expect(own.secrets.GITHUB_TOKEN).toBe(`invented-github-${a}`);
    expect(await readSettings(db, KEY, b)).toMatchObject({
      status: 'ok',
      secrets: { X_BEARER_TOKEN: `invented-x-${b}` },
    });
  });

  it.each(['corrupt', 'copied peer ciphertext', 'wrong key'] as const)(
    'preserves A’s %s and refuses fallback while B still reads and writes',
    async (failure) => {
      const peer = await settingsRow(b);
      const opaque =
        failure === 'copied peer ciphertext'
          ? peer.value
          : failure === 'wrong key'
            ? sealSettings({ X_BEARER_TOKEN: 'invented-old-key' }, OTHER_KEY, a)
            : 'invented-corrupt-ciphertext';
      await db
        .update(workspaceSettings)
        .set({ value: opaque })
        .where(eq(workspaceSettings.workspaceId, a));
      const original = await settingsRow(a);
      const originalSources = await sourceRows(a);
      expect(await readSettings(db, KEY, a)).toMatchObject({
        status: 'unreadable',
      });
      expect(
        await effectiveConfig(
          db,
          { ...ENV, X_BEARER_TOKEN: 'invented-env-must-not-rescue-A' },
          a,
        ),
      ).toMatchObject({ status: 'unreadable' });
      expect(
        await save(a, { set: { GITHUB_TOKEN: 'invented-replacement' } }),
      ).toBe('unreadable');
      expect(await save(a, { clear: ['X_BEARER_TOKEN'] })).toBe('unreadable');
      expect(await settingsRow(a)).toEqual(original);
      expect(await sourceRows(a)).toEqual(originalSources);
      expect(await effectiveConfig(db, ENV, b)).toMatchObject({
        status: 'ok',
        config: { X_BEARER_TOKEN: `invented-x-${b}` },
      });
      expect(
        await save(b, { set: { GITHUB_TOKEN: 'invented-peer-updated' } }),
      ).toBe('ok');
      expect(await readSettings(db, KEY, b)).toMatchObject({
        status: 'ok',
        secrets: { GITHUB_TOKEN: 'invented-peer-updated' },
      });
      expect(await settingsRow(a)).toEqual(original);
    },
  );

  it('resets only eligible A while preserving B’s complete settings and sources', async () => {
    await db
      .update(workspaceSettings)
      .set({ value: 'invented-unreadable-reset-target' })
      .where(eq(workspaceSettings.workspaceId, a));
    const peer = await settingsRow(b);
    const peerSources = await sourceRows(b);
    const ownSources = await sourceRows(a);
    const target = await settingsRow(a);
    expect(await resetSettings(db, KEY, a, target.revision, NOW)).toBe('ok');
    expect(await readSettings(db, KEY, a)).toMatchObject({
      status: 'ok',
      secrets: {},
    });
    expect(await settingsRow(b)).toEqual(peer);
    expect(await sourceRows(b)).toEqual(peerSources);
    expect(await sourceRows(a)).toEqual(
      ownSources.map(({ source }) => ({
        source: source.type === 'x' ? { ...source, enabled: false } : source,
      })),
    );
    expect(
      await db
        .select({ workspaceId: securityEvents.workspaceId })
        .from(securityEvents),
    ).toEqual([{ workspaceId: a }]);
  });
});
