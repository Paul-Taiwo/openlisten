import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  loadPacks,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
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

import { relabelAction } from '../lib/feed/relabelAction.ts';

const { mockProjectChoice, mockRequireSession, mockServerDb, mockServerPacks } =
  vi.hoisted(() => ({
    mockProjectChoice: vi.fn(),
    mockRequireSession: vi.fn(),
    mockServerDb: vi.fn(),
    mockServerPacks: vi.fn(),
  }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/requireSession.ts', () => ({
  requireSession: mockRequireSession,
}));
vi.mock('../lib/projects/projectChoice.ts', () => ({
  projectChoice: mockProjectChoice,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));
vi.mock('../lib/server/serverPacks.ts', () => ({
  serverPacks: mockServerPacks,
}));

const { labelCorrections, mentions, projects } = schema;

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let otherProjectId: string;
let originalId: string;
let copyId: string;
let foreignId: string;

async function insertProject(name: string): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name,
      description: name,
      packs: ['ng'],
    })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('project insert returned no row');
  return row.id;
}

async function insertMention(
  project: string,
  externalId: string,
  duplicateOf: string | null,
): Promise<string> {
  const [row] = await db
    .insert(mentions)
    .values({
      projectId: project,
      sourceType: 'x',
      externalId,
      url: `https://example.com/${externalId}`,
      text: 'Zuripay charged me twice',
      createdAt: new Date('2026-10-14T10:00:00Z'),
      contentHash: 'hash',
      duplicateOf,
      label: 'complaint',
      parentLabel: 'complaint',
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('mention insert returned no row');
  return row.id;
}

async function labels(): Promise<string[]> {
  const rows = await db
    .select({ label: mentions.label, parentLabel: mentions.parentLabel })
    .from(mentions)
    .where(eq(mentions.projectId, projectId));
  return rows.map((row) => `${String(row.label)}/${String(row.parentLabel)}`);
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  mockServerPacks.mockResolvedValue(await loadPacks(['ng']));
  projectId = await insertProject('Zuripay');
  otherProjectId = await insertProject('Elsewhere');
  originalId = await insertMention(projectId, 'a', null);
  copyId = await insertMention(projectId, 'b', originalId);
  foreignId = await insertMention(otherProjectId, 'c', null);
});

beforeEach(async () => {
  mockRequireSession.mockResolvedValue(undefined);
  const zuripay = { id: projectId, name: 'Zuripay', packs: ['ng'] };
  mockProjectChoice.mockResolvedValue({
    all: [zuripay, { id: otherProjectId, name: 'Elsewhere', packs: ['ng'] }],
    current: zuripay,
  });
  await db.delete(labelCorrections);
  await db
    .update(mentions)
    .set({ label: 'complaint', parentLabel: 'complaint' });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('relabelAction', () => {
  it('relabels the whole copy group and records the correction once', async () => {
    expect(await relabelAction(projectId, copyId, 'double_debit')).toEqual({
      ok: true,
    });
    expect(await labels()).toEqual([
      'double_debit/complaint',
      'double_debit/complaint',
    ]);
    expect(
      await db
        .select({
          mentionId: labelCorrections.mentionId,
          fromLabel: labelCorrections.fromLabel,
          toLabel: labelCorrections.toLabel,
          toParentLabel: labelCorrections.toParentLabel,
        })
        .from(labelCorrections),
    ).toEqual([
      {
        mentionId: originalId,
        fromLabel: 'complaint',
        toLabel: 'double_debit',
        toParentLabel: 'complaint',
      },
    ]);
  });

  it('writes nothing when the label does not change', async () => {
    expect(await relabelAction(projectId, originalId, 'complaint')).toEqual({
      ok: true,
    });
    expect(await db.select().from(labelCorrections)).toEqual([]);
  });

  it('refuses a label outside the core labels and active packs', async () => {
    expect(await relabelAction(projectId, originalId, 'made_up')).toEqual({
      ok: false,
    });
    expect(await labels()).toEqual([
      'complaint/complaint',
      'complaint/complaint',
    ]);
  });

  it('refuses a mention from another project', async () => {
    expect(await relabelAction(projectId, foreignId, 'bug')).toEqual({
      ok: false,
    });
    expect(await db.select().from(labelCorrections)).toEqual([]);
    const [foreign] = await db
      .select({ label: mentions.label })
      .from(mentions)
      .where(eq(mentions.id, foreignId));
    expect(foreign?.label).toBe('complaint');
  });

  it('refuses input that is not a mention id', async () => {
    expect(await relabelAction(projectId, 'not-a-uuid', 'bug')).toEqual({
      ok: false,
    });
  });

  it('writes nothing without a session', async () => {
    mockRequireSession.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(relabelAction(projectId, originalId, 'bug')).rejects.toThrow(
      'NEXT_REDIRECT',
    );
    expect(await labels()).toEqual([
      'complaint/complaint',
      'complaint/complaint',
    ]);
    expect(await db.select().from(labelCorrections)).toEqual([]);
  });

  it('refuses a project id that is not one of the projects', async () => {
    expect(
      await relabelAction(
        '00000000-0000-4000-8000-000000000000',
        originalId,
        'bug',
      ),
    ).toEqual({ ok: false });
    expect(await db.select().from(labelCorrections)).toEqual([]);
  });
});
