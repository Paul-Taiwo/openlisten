import {
  DEFAULT_WORKSPACE_ID,
  createDb,
  runMigrations,
  schema,
} from '@openlisten/core';
import { createTestDatabase } from '@openlisten/core/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { getFeedMentions } from '../lib/feed/queries/getFeedMentions.ts';
import { feedParamsSchema } from '../lib/schemas.ts';

const { mockServerDb } = vi.hoisted(() => ({ mockServerDb: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const { mentions, projects } = schema;
const NOW = new Date('2026-10-14T12:00:00Z');

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let db: ReturnType<typeof createDb>;
let projectId: string;
let doneId: string;
let copyId: string;
let debitId: string;

async function add(
  externalId: string,
  values: Partial<typeof mentions.$inferInsert>,
): Promise<string> {
  const [row] = await db
    .insert(mentions)
    .values({
      projectId,
      sourceType: 'x',
      externalId,
      url: `https://example.com/${externalId}`,
      text: `post ${externalId}`,
      createdAt: new Date('2026-10-14T11:00:00Z'),
      contentHash: externalId,
      ...values,
    })
    .returning({ id: mentions.id });
  if (row === undefined) throw new Error('mention insert returned no row');
  return row.id;
}

async function ids(params: Record<string, string>): Promise<string[]> {
  const { mentions: rows } = await getFeedMentions(
    projectId,
    feedParamsSchema.parse(params),
    NOW,
  );
  return rows.map((row) => row.url.replace('https://example.com/', ''));
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url);
  db = createDb(testDb.url);
  mockServerDb.mockReturnValue(db);
  const [project] = await db
    .insert(projects)
    .values({
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: 'Zuripay',
      description: 'payments',
    })
    .returning({ id: projects.id });
  if (project === undefined) throw new Error('project insert returned no row');
  projectId = project.id;
  const debit = await add('debit', {
    text: 'Zuripay charged me twice',
    label: 'double_debit',
    parentLabel: 'complaint',
    relevance: 94,
    createdAt: new Date('2026-10-14T11:50:00Z'),
  });
  debitId = debit;
  copyId = await add('debit-copy', {
    sourceType: 'rss',
    author: 'Payments newsletter',
    text: 'Zuripay charged me twice',
    duplicateOf: debit,
    createdAt: new Date('2026-10-14T11:55:00Z'),
  });
  await add('bug', {
    sourceType: 'github',
    text: 'Webhook signature fails',
    label: 'bug',
    parentLabel: 'bug',
    relevance: 91,
    createdAt: new Date('2026-10-14T11:40:00Z'),
  });
  doneId = await add('done', {
    label: 'praise',
    parentLabel: 'praise',
    relevance: 70,
    handled: true,
  });
  await add('new', { createdAt: new Date('2026-10-14T11:59:00Z') });
});

afterAll(async () => {
  await db.$client.end();
  await testDb.drop();
});

describe('feedMentions with a linked mention', () => {
  it('includes a linked mention the filters would hide, and focuses it', async () => {
    const result = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({ mention: doneId }),
      NOW,
    );
    expect(result.mentions[0]?.id).toBe(doneId);
    expect(result).toMatchObject({ focusId: doneId, missingMention: false });
  });

  it('focuses the original when the link names a copy', async () => {
    const result = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({ mention: copyId }),
      NOW,
    );
    expect(result.focusId).toBe(debitId);
    expect(result.mentions.map((row) => row.id)).not.toContain(copyId);
  });

  it('reports a linked mention that does not exist in the project', async () => {
    const result = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({
        mention: '00000000-0000-4000-8000-000000000000',
      }),
      NOW,
    );
    expect(result.missingMention).toBe(true);
  });
});

describe('feedMentions', () => {
  it('lists open originals newest first, with copies attached', async () => {
    const { mentions: rows } = await getFeedMentions(
      projectId,
      feedParamsSchema.parse({}),
      NOW,
    );
    expect(
      rows.map((row) => row.url.replace('https://example.com/', '')),
    ).toEqual(['new', 'debit', 'bug']);
    expect(rows[1]?.copies).toEqual([
      { sourceType: 'rss', author: 'Payments newsletter' },
    ]);
  });

  it('switches between open, handled and all', async () => {
    expect(await ids({ status: 'handled' })).toEqual(['done']);
    expect(await ids({ status: 'all' })).toEqual([
      'new',
      'debit',
      'bug',
      'done',
    ]);
  });

  it('matches a core label against its pack sub-labels', async () => {
    expect(await ids({ label: 'complaint' })).toEqual(['debit']);
    expect(await ids({ label: 'double_debit' })).toEqual(['debit']);
  });

  it('filters by source, minimum relevance and search text', async () => {
    expect(await ids({ source: 'github' })).toEqual(['bug']);
    expect(await ids({ min: '92' })).toEqual(['debit']);
    expect(await ids({ q: 'signature' })).toEqual(['bug']);
  });

  it('sorts by relevance with unclassified mentions last', async () => {
    expect(await ids({ sort: 'relevance' })).toEqual(['debit', 'bug', 'new']);
  });
});

describe('feedParamsSchema', () => {
  it('falls back to the open, latest, unfiltered feed on bad input', () => {
    expect(
      feedParamsSchema.parse({
        status: 'deleted',
        sort: ['latest', 'relevance'],
        label: 'DROP TABLE',
        source: 'linkedin',
        min: '500',
      }),
    ).toEqual({
      status: 'open',
      sort: 'latest',
      q: '',
      label: null,
      source: null,
      min: 0,
      mention: null,
    });
  });
});
