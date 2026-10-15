import { DEFAULT_WORKSPACE_ID } from '../src/constants.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestDatabase } from '../src/testing/createTestDatabase.ts';
import { createDb } from '../src/db/createDb.ts';
import { runMigrations } from '../src/db/runMigrations.ts';
import { mentions, projects } from '../src/db/schema.ts';
import type { Db, TestDatabase } from '../src/types.ts';

let testDb: TestDatabase;
let db: Db;

const mention = (projectId: string) => ({
  projectId,
  sourceType: 'hn',
  externalId: '42',
  url: 'https://news.ycombinator.com/item?id=42',
  text: 'example post',
  createdAt: new Date('2026-10-13T00:00:00Z'),
  contentHash: 'hash-42',
});

beforeAll(async () => {
  testDb = await createTestDatabase();
  await Promise.all([runMigrations(testDb.url), runMigrations(testDb.url)]);
  db = createDb(testDb.url);
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

const createProject = async (name: string) => {
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name,
      description: `${name} description`,
    })
    .returning({ id: projects.id });
  if (!project) throw new Error('project insert returned no row');
  return project.id;
};

describe('mentions uniqueness', () => {
  it('rejects the same post twice in one project', async () => {
    const projectId = await createProject('first');
    await db.insert(mentions).values(mention(projectId));

    await expect(
      db.insert(mentions).values(mention(projectId)),
    ).rejects.toMatchObject({
      cause: {
        constraint_name: 'mentions_project_source_external_unique',
      },
    });
  });

  it('allows the same post in another project', async () => {
    const projectId = await createProject('second');
    await expect(
      db.insert(mentions).values(mention(projectId)),
    ).resolves.toBeDefined();
  });

  it('allows the same external id from another source type', async () => {
    const projectId = await createProject('third');
    await db.insert(mentions).values(mention(projectId));
    await expect(
      db.insert(mentions).values({ ...mention(projectId), sourceType: 'x' }),
    ).resolves.toBeDefined();
  });
});
