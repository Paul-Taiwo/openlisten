import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { register } from '../instrumentation.ts';
import { ENV_KEYS_UNUSED } from '../lib/constants.ts';

const { fatal, warn } = vi.hoisted(() => ({ fatal: vi.fn(), warn: vi.fn() }));
vi.mock('../../../packages/core/src/logger/createLogger.ts', () => ({
  createLogger: () => ({ fatal, warn }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fatal.mockReset();
  warn.mockReset();
});
function environment(databaseUrl: string) {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('DATABASE_URL', databaseUrl);
  vi.stubEnv('REDIS_URL', 'redis://localhost');
}
describe('web startup validation', () => {
  it('starts on valid infrastructure and ignores product env such as an unknown region pack', async () => {
    environment('postgres://localhost/test');
    vi.stubEnv('REGION_PACKS', 'missing-pack');
    vi.stubEnv('LLM_PROVIDER', 'not-a-provider');
    await expect(register()).resolves.toBeUndefined();
    expect(fatal).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
    const { keys } = z
      .object({ keys: z.array(z.string()) })
      .parse(warn.mock.calls[0]?.[0]);
    expect(keys).toContain('REGION_PACKS');
    expect(keys).toContain('LLM_PROVIDER');
    expect(warn.mock.calls[0]?.[1]).toBe(ENV_KEYS_UNUSED);
    expect(JSON.stringify(warn.mock.calls[0])).not.toContain('not-a-provider');
  });
  it('fails startup when infrastructure env is invalid', async () => {
    environment('not-a-url');
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('startup rejected');
    });
    await expect(register()).rejects.toThrow('startup rejected');
    expect(exit).toHaveBeenCalledWith(1);
    expect(fatal).toHaveBeenCalled();
  });
});
