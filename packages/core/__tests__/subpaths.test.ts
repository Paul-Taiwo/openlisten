import { describe, expect, it } from 'vitest';
import { z } from 'zod';

describe('public subpaths', () => {
  it.each([
    [
      '@openlisten/core/config',
      [
        'RETIRED_ENV_NOTICE',
        'leftoverEnvKeys',
        'loadBootstrapConfig',
        'loadConfig',
        'retiredEnvKeys',
      ],
    ],
    ['@openlisten/core/logger', ['createLogger']],
    [
      '@openlisten/core/testing',
      [
        'createSingleConnectionDb',
        'createTestDatabase',
        'deniedPolicyFetch',
        'initializeSettings',
        'noExceptionsPolicy',
        'seedLinearRoute',
        'testConfig',
        'testEnv',
      ],
    ],
    [
      '@openlisten/core/packs',
      [
        'DEFAULT_PACKS_DIR',
        'loadPacks',
        'packCodes',
        'projectPacks',
        'regionPackSchema',
        'xHandleSchema',
      ],
    ],
  ])('%s keeps its runtime exports', async (path, names) => {
    const exported = z
      .record(z.string(), z.unknown())
      .parse(await import(path));
    expect(Object.keys(exported).sort()).toEqual([...names].sort());
  });
});
