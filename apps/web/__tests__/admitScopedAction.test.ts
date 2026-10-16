import { z } from 'zod';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { admitScopedAction } from '../lib/auth/admitScopedAction.ts';
import { ownerContext } from './fakes/ownerContext.ts';

const { mockActionScope } = vi.hoisted(() => ({ mockActionScope: vi.fn() }));

vi.mock('server-only', () => ({}));
vi.mock('../lib/auth/actionScope.ts', () => ({ actionScope: mockActionScope }));

const PROJECT = '00000000-0000-4000-8000-0000000000c1';
const lengthOf = z.object({
  name: z.string().transform((text) => text.length),
});

beforeEach(() => {
  mockActionScope.mockReset();
});

describe('admitScopedAction', () => {
  it('refuses before parsing when the scope is refused', async () => {
    mockActionScope.mockResolvedValue(null);
    const parse = vi.spyOn(lengthOf, 'safeParse');
    expect(
      await admitScopedAction(['triage'], { projectId: PROJECT }, lengthOf, {
        name: 'zuripay',
      }),
    ).toEqual({ status: 'refused' });
    expect(mockActionScope).toHaveBeenCalledWith(['triage'], {
      projectId: PROJECT,
    });
    expect(parse).not.toHaveBeenCalled();
  });

  it('reports invalid input once the scope is admitted', async () => {
    mockActionScope.mockResolvedValue(ownerContext);
    expect(
      await admitScopedAction(['triage'], { projectId: PROJECT }, lengthOf, {
        name: 42,
      }),
    ).toEqual({ status: 'invalid' });
  });

  it('returns the context and the parsed, transformed input when admitted', async () => {
    mockActionScope.mockResolvedValue(ownerContext);
    expect(
      await admitScopedAction(['triage'], { projectId: PROJECT }, lengthOf, {
        name: 'zuripay',
      }),
    ).toEqual({
      status: 'admitted',
      context: ownerContext,
      input: { name: 7 },
    });
  });
});
