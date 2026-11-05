import {
  createDb,
  createLogger,
  loadPacks,
  type BudgetGuard,
  type Project,
  type Source,
} from '@openlisten/core';
import { testConfig } from '@openlisten/core/testing';
import { afterAll, describe, expect, it } from 'vitest';

import { createPollers } from '../src/polling/createPollers.ts';
import { searchInput } from '../src/polling/searchInput.ts';

const { config, limits } = testConfig(
  {},
  {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    REDIS_URL: 'redis://localhost:6379',
  },
);
const db = createDb(config.DATABASE_URL);

afterAll(async () => {
  await db.$client.end();
});

const source: Source = {
  id: 's',
  projectId: 'p',
  type: 'x',
  config: {},
  cursor: null,
  pollIntervalMinutes: 30,
  surgeUntil: null,
  enabled: true,
  pollGeneration: 0,
};
const project: Project = {
  id: 'p',
  workspaceId: 'w',
  name: 'p',
  website: null,
  description: 'd',
  xHandle: null,
  packs: [],
  keywords: ['x'],
  negativeKeywords: [],
  founderHandles: [],
  draft: false,
  sample: false,
  xCapUsd: null,
  llmBudgetUsd: null,
  briefTime: null,
  briefTimezone: null,
  briefQuietDay: null,
  suggestedAt: null,
  deletedAt: null,
  deletedBy: null,
};
const budget: BudgetGuard = {
  reserve: () => Promise.reject(new Error('not used')),
};
const context = {
  source,
  project,
  budget,
  surgeActive: false,
  signal: new AbortController().signal,
};

const silent = createLogger({ name: 'test', level: 'silent' });

describe('searchInput', () => {
  it('gives a poller only the installed packs the project chose, in its order', async () => {
    const [ng] = await loadPacks(['ng']);
    if (ng === undefined) throw new Error('no ng pack');
    const other = { ...ng, id: 'zz' };
    expect(
      searchInput(context, [ng, other]).packs.map((pack) => pack.id),
    ).toEqual([]);
    expect(
      searchInput(
        { ...context, project: { ...project, packs: ['zz', 'ng'] } },
        [ng, other],
      ).packs.map((pack) => pack.id),
    ).toEqual(['zz', 'ng']);
  });
});

describe('createPollers', () => {
  it.each(['github', 'bluesky', 'reddit', 'x'])(
    'leaves %s off without its credentials',
    (type) => {
      expect(
        createPollers(db, config, limits, silent, [], () => new Date(), 'w')[
          type
        ]?.(context),
      ).toBeNull();
    },
  );

  it('registers every source type', () => {
    expect(
      Object.keys(
        createPollers(db, config, limits, silent, [], () => new Date(), 'w'),
      ).sort(),
    ).toEqual(['bluesky', 'github', 'hn', 'lobsters', 'reddit', 'rss', 'x']);
  });
});
