import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

import {
  INFRA_CONFIG_KEYS,
  ADMIN_CONFIG_KEYS,
  PRICE_CONFIG_KEYS,
  RETIRED_SETTINGS_KEYS,
  WORKSPACE_CONFIG_KEYS,
} from './packages/core/src/constants.ts';

const TEST_CONNECTION_KEYS = ['DATABASE_URL', 'REDIS_URL'];
const PROJECT_PARENTS = ['apps', 'packages'];
const PROJECT_SCOPE = '@openlisten/';
const TEST_WORKER_CEILING = 4;
const MAX_TEST_WORKERS = Math.min(TEST_WORKER_CEILING, availableParallelism());
const EGRESS_SETUP = resolve('packages/core/__tests__/egress/egressSetup.ts');
const ENV_GUARD_SETUP = resolve(
  'packages/core/__tests__/process/guardTests.ts',
);
for (const key of [
  ...INFRA_CONFIG_KEYS,
  ...ADMIN_CONFIG_KEYS,
  ...PRICE_CONFIG_KEYS,
  ...WORKSPACE_CONFIG_KEYS,
  ...RETIRED_SETTINGS_KEYS,
]) {
  if (!TEST_CONNECTION_KEYS.includes(key))
    Reflect.deleteProperty(process.env, key);
}

const projects = PROJECT_PARENTS.flatMap((parent) =>
  readdirSync(parent)
    .filter((name) => existsSync(join(parent, name, 'package.json')))
    .map((name) => ({
      extends: true,
      test: { name: `${PROJECT_SCOPE}${name}`, root: join(parent, name) },
    })),
);

export default defineConfig({
  envDir: false,
  resolve: { tsconfigPaths: true },
  test: {
    setupFiles: [EGRESS_SETUP, ENV_GUARD_SETUP],
    env: {
      OPENLISTEN_TEST_CHECKOUT: fileURLToPath(new URL('.', import.meta.url)),
    },
    maxWorkers: MAX_TEST_WORKERS,
    projects,
  },
});
