import { beforeEach, describe, expect, it, vi } from 'vitest';

import { projectById } from '../lib/projects/projectById.ts';
import { projectParamSchema } from '../lib/schemas.ts';

const { mockProjectChoice } = vi.hoisted(() => ({
  mockProjectChoice: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('../lib/projects/projectChoice.ts', () => ({
  projectChoice: mockProjectChoice,
}));

const ZURIPAY = {
  id: '6b9c8a59-63a9-4bd4-9ac8-3f6f2c6c1a01',
  name: 'Zuripay',
  packs: [],
};
const SANDBOX = {
  id: '0e0d8a1f-9a4b-4c4e-8d4a-5d1f3c2b1a02',
  name: 'Zuripay sandbox',
  packs: [],
};

beforeEach(() => {
  mockProjectChoice.mockResolvedValue({
    all: [ZURIPAY, SANDBOX],
    current: ZURIPAY,
  });
});

const WORKSPACE = '00000000-0000-4000-8000-000000000001';

describe('projectById', () => {
  it('uses the selected project when the URL names none', async () => {
    expect(await projectById(WORKSPACE, undefined)).toMatchObject({
      current: ZURIPAY,
    });
  });

  it('uses the project the URL names', async () => {
    expect(await projectById(WORKSPACE, SANDBOX.id)).toMatchObject({
      current: SANDBOX,
    });
  });

  it('refuses unknown, malformed and repeated project ids', async () => {
    expect(
      await projectById(WORKSPACE, '00000000-0000-4000-8000-000000000000'),
    ).toBeNull();
    expect(await projectById(WORKSPACE, 'not-a-uuid')).toBeNull();
    const repeated = projectParamSchema.parse({
      project: [SANDBOX.id, ZURIPAY.id],
    });
    expect(await projectById(WORKSPACE, repeated.project)).toBeNull();
  });
});
