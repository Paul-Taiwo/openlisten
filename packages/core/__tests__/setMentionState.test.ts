import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { mentions, projects } from '../src/db/schema.ts';
import { setMentionState } from '../src/mentions/setMentionState.ts';
import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import type { Db, TestDatabase } from '../src/types.ts';

let testDb: TestDatabase;
let db: Db;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

async function project(name: string): Promise<string> {
  const [row] = await db
    .insert(projects)
    .values({ workspaceId: DEFAULT_WORKSPACE_ID, name, description: name })
    .returning({ id: projects.id });
  if (row === undefined) throw new Error('project insert returned no row');
  return row.id;
}

async function mention(
  projectId: string,
  externalId: string,
  duplicateOf: string | null,
): Promise<string> {
  const [row] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'hn',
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

async function handledState(projectId: string): Promise<boolean[]> {
  const rows = await db
    .select({ handled: mentions.handled, externalId: mentions.externalId })
    .from(mentions);
  return rows
    .filter((row) => row.externalId.startsWith(projectId))
    .map((row) => row.handled);
}

describe('setMentionState', () => {
  it('marks the original and every copy when given a copy', async () => {
    const projectId = await project('group');
    const original = await mention(projectId, `${projectId}-a`, null);
    const copy = await mention(projectId, `${projectId}-b`, original);
    await mention(projectId, `${projectId}-c`, original);

    expect(await setMentionState(db, projectId, copy, 'handled')).toBe(3);
    expect(await handledState(projectId)).toEqual([true, true, true]);

    expect(await setMentionState(db, projectId, original, 'open')).toBe(3);
    expect(await handledState(projectId)).toEqual([false, false, false]);
  });

  it('keeps a mention in one state: dismissing clears handled and back', async () => {
    const projectId = await project('dismiss');
    const original = await mention(projectId, `${projectId}-a`, null);
    await mention(projectId, `${projectId}-b`, original);
    const states = async () =>
      (
        await db
          .select({
            handled: mentions.handled,
            dismissed: mentions.dismissed,
          })
          .from(mentions)
          .where(eq(mentions.projectId, projectId))
      ).map(({ handled, dismissed }) => ({ handled, dismissed }));

    await setMentionState(db, projectId, original, 'handled');
    expect(await setMentionState(db, projectId, original, 'dismissed')).toBe(2);
    expect(await states()).toEqual([
      { handled: false, dismissed: true },
      { handled: false, dismissed: true },
    ]);
    await setMentionState(db, projectId, original, 'handled');
    expect(await states()).toEqual([
      { handled: true, dismissed: false },
      { handled: true, dismissed: false },
    ]);
    await expect(
      db
        .update(mentions)
        .set({ handled: true, dismissed: true })
        .where(eq(mentions.id, original)),
    ).rejects.toThrow();
  });

  it('leaves other projects alone and reports an unknown mention', async () => {
    const mine = await project('mine');
    const theirs = await project('theirs');
    const other = await mention(theirs, `${theirs}-a`, null);

    expect(await setMentionState(db, mine, other, 'handled')).toBeNull();
    expect(await handledState(theirs)).toEqual([false]);
  });
});
