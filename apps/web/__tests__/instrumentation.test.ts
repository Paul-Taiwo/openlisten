import { afterEach, describe, expect, it, vi } from 'vitest';

import { register } from '../instrumentation.ts';

const { fatal } = vi.hoisted(() => ({ fatal: vi.fn() }));
vi.mock('../../../packages/core/src/logger/createLogger.ts', () => ({
  createLogger: () => ({ fatal }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fatal.mockReset();
});
function environment(pack: string) {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('DATABASE_URL', 'postgres://localhost/test');
  vi.stubEnv('REDIS_URL', 'redis://localhost');
  vi.stubEnv('REGION_PACKS', pack);
}
describe('web pack startup validation', () => {
  it('starts with the validated Nigeria pack', async () => {
    environment('ng');
    await expect(register()).resolves.toBeUndefined();
    expect(fatal).not.toHaveBeenCalled();
  });
  it('fails startup when an active pack cannot be loaded', async () => {
    environment('missing-pack');
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('startup rejected');
    });
    await expect(register()).rejects.toThrow('startup rejected');
    expect(exit).toHaveBeenCalledWith(1);
    expect(fatal).toHaveBeenCalled();
  });
});
