import {
  DEFAULT_WORKSPACE_ID,
  createDb,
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

import { setMentionStateAction } from '../lib/feed/actions/setMentionStateAction.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const { mockActionScope, mockProjectChoice, mockServerDb } = vi.hoisted(() => ({
  mockActionScope: vi.fn(),
  mockProjectChoice: vi.fn(),
  mockServerDb: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => ({ actionScope: mockActionScope }));
vi.mock('../lib/auth/recheckScope.ts', () => import('./fakes/recheckScope.ts'));
vi.mock(
  '../lib/auth/liveAuthority.ts',
  () => import('./fakes/liveAuthority.ts'),
);
vi.mock('../lib/projects/projectChoice.ts', () => ({
  projectChoice: mockProjectChoice,
}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const { mentions, projects } = schema;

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
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name, description: name })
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
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('mention insert returned no row');
  return row.id;
}

async function handledIn(project: string): Promise<boolean[]> {
  const rows = await db
    .select({ handled: mentions.handled })
    .from(mentions)
    .where(eq(mentions.projectId, project));
  return rows.map((row) => row.handled);
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  await db.insert(schema.users).values({
    id: ownerContext.principal.userId,
    email: 'owner@example.test',
    passwordHash: 'unused',
    superAdmin: true,
    passwordChangedAt: new Date(),
  });
  projectId = await insertProject('Zuripay');
  otherProjectId = await insertProject('Elsewhere');
  originalId = await insertMention(projectId, 'a', null);
  copyId = await insertMention(projectId, 'b', originalId);
  foreignId = await insertMention(otherProjectId, 'c', null);
});

beforeEach(async () => {
  mockActionScope.mockResolvedValue(ownerContext);
  const zuripay = { id: projectId, name: 'Zuripay', packs: [] };
  mockProjectChoice.mockResolvedValue({
    all: [zuripay, { id: otherProjectId, name: 'Elsewhere', packs: [] }],
    current: zuripay,
  });
  await db.update(mentions).set({ handled: false });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('setMentionStateAction', () => {
  it('marks the whole copy group handled from a copy, asking for triage on the project', async () => {
    expect(await setMentionStateAction(projectId, copyId, 'handled')).toEqual({
      ok: true,
    });
    expect(mockActionScope).toHaveBeenCalledWith(['triage'], { projectId });
    expect(await handledIn(projectId)).toEqual([true, true]);
    expect(await handledIn(otherProjectId)).toEqual([false]);
  });

  it('refuses a mention id that is not a uuid, and a handled flag that is not a boolean, writing nothing', async () => {
    const client: {
      call(
        project: string,
        mention: string,
        handled: unknown,
      ): Promise<unknown>;
    } = { call: setMentionStateAction };
    expect(
      await setMentionStateAction(projectId, 'not-a-uuid', 'handled'),
    ).toEqual({
      ok: false,
    });
    expect(await client.call(projectId, originalId, 'yes')).toEqual({
      ok: false,
    });
    expect(await handledIn(projectId)).toEqual([false, false]);
  });

  it('writes nothing when the request is not authorized', async () => {
    mockActionScope.mockResolvedValue(null);
    expect(
      await setMentionStateAction(projectId, originalId, 'handled'),
    ).toEqual({
      ok: false,
    });
    expect(await handledIn(projectId)).toEqual([false, false]);
  });

  it('refuses a mention from another project, and a project that is not one of the projects', async () => {
    expect(
      await setMentionStateAction(projectId, foreignId, 'handled'),
    ).toEqual({
      ok: false,
    });
    mockProjectChoice.mockResolvedValue({ all: [], current: null });
    expect(
      await setMentionStateAction(
        '00000000-0000-4000-8000-000000000000',
        originalId,
        'handled',
      ),
    ).toEqual({ ok: false });
    expect(await handledIn(otherProjectId)).toEqual([false]);
    expect(await handledIn(projectId)).toEqual([false, false]);
  });
});
