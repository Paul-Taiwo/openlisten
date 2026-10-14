import {
  createLogger,
  loadConfig,
  type BudgetGuard,
  type Project,
  type Source,
} from '@openlisten/core';
import { describe, expect, it } from 'vitest';

import { createPollers } from '../src/polling/createPollers.ts';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
};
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
  name: 'p',
  website: null,
  description: 'd',
  xHandle: null,
  packs: [],
  keywords: ['x'],
  negativeKeywords: [],
  founderHandles: [],
  draft: false,
};
const budget: BudgetGuard = {
  reserve: () => Promise.reject(new Error('not used')),
};
const context = { source, project, budget, surgeActive: false };

const silent = createLogger({ name: 'test', level: 'silent' });

describe('createPollers', () => {
  it.each(['github', 'bluesky', 'reddit', 'x'])(
    'leaves %s off without its credentials',
    (type) => {
      expect(
        createPollers(loadConfig(base), silent, [], () => new Date())[type]?.(
          context,
        ),
      ).toBeNull();
    },
  );

  it('registers every source type', () => {
    expect(
      Object.keys(
        createPollers(loadConfig(base), silent, [], () => new Date()),
      ).sort(),
    ).toEqual(['bluesky', 'github', 'hn', 'lobsters', 'reddit', 'rss', 'x']);
  });
});
