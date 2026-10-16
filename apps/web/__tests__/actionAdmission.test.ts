import { beforeEach, describe, expect, it, vi } from 'vitest';

import { saveConnectionsAction } from '../lib/connections/actions/saveConnectionsAction.ts';
import { saveRouteAction } from '../lib/routes/actions/saveRouteAction.ts';
import { saveRoutesAction } from '../lib/routes/actions/saveRoutesAction.ts';
import { testRouteAction } from '../lib/routes/actions/testRouteAction.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const { mockActionScope, mockServerDb } = vi.hoisted(() => ({
  mockActionScope: vi.fn(),
  mockServerDb: vi.fn(() => {
    throw new Error('no database work is expected');
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => ({ actionScope: mockActionScope }));
vi.mock('../lib/server/serverDb.ts', () => ({ serverDb: mockServerDb }));

const PROJECT = '00000000-0000-4000-8000-0000000000c2';
const SLACK = { kind: 'slack', webhookUrl: 'https://hooks.slack.com/x' };
const ADD = { add: null, remove: [], password: null };

beforeEach(() => {
  mockActionScope.mockReset();
});

describe('scoped action admission mappings', () => {
  it('maps a refused scope to each action’s refusal without parsing or touching the database', async () => {
    mockActionScope.mockResolvedValue(null);
    expect(
      await saveRouteAction(PROJECT, { op: 'remove', id: 'x' }, null),
    ).toBe('failed');
    expect(await saveRoutesAction(PROJECT, ADD)).toBe('failed');
    expect(await testRouteAction(PROJECT, SLACK, null)).toBe('unavailable');
    expect(
      await saveConnectionsAction(PROJECT, {
        set: {},
        clear: [],
        revision: 0,
        sources: { hn: false, lobsters: false, rss: [] },
        password: null,
      }),
    ).toBe('failed');
    expect(mockServerDb).not.toHaveBeenCalled();
  });

  it('maps admitted but invalid input to invalid without touching the database', async () => {
    mockActionScope.mockResolvedValue(ownerContext);
    const client: {
      saveOne(
        project: string,
        change: unknown,
        password: unknown,
      ): Promise<unknown>;
      saveMany(project: string, save: unknown): Promise<unknown>;
      saveConnections(project: string, form: unknown): Promise<unknown>;
    } = {
      saveOne: saveRouteAction,
      saveMany: saveRoutesAction,
      saveConnections: saveConnectionsAction,
    };
    expect(await client.saveOne(PROJECT, { op: 'rename' }, null)).toBe(
      'invalid',
    );
    expect(await client.saveMany('not-a-uuid', ADD)).toBe('invalid');
    expect(
      await testRouteAction(PROJECT, { kind: 'carrier-pigeon' }, null),
    ).toBe('invalid');
    expect(await testRouteAction(PROJECT, SLACK, 42)).toBe('invalid');
    expect(await client.saveConnections(PROJECT, { set: 'x' })).toBe('invalid');
    expect(mockServerDb).not.toHaveBeenCalled();
  });
});
