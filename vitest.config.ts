import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

import { defineConfig } from 'vitest/config';

import {
  INFRA_CONFIG_KEYS,
  OPERATOR_CONFIG_KEYS,
  PRICE_CONFIG_KEYS,
  RETIRED_SETTINGS_KEYS,
  RETIRED_ENV_KEYS,
  WORKSPACE_CONFIG_KEYS,
} from './packages/core/src/constants.ts';

const TEST_CONNECTION_KEYS = ['DATABASE_URL', 'REDIS_URL'];
const PROJECT_PARENTS = ['apps', 'packages'];
const PROJECT_SCOPE = '@openlisten/';
const MAX_TEST_WORKERS = 4;
const EGRESS_SETUP = resolve('packages/core/__tests__/egress/egressSetup.ts');
const local = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
for (const key of [
  ...INFRA_CONFIG_KEYS,
  ...OPERATOR_CONFIG_KEYS,
  ...PRICE_CONFIG_KEYS,
  ...WORKSPACE_CONFIG_KEYS,
  ...RETIRED_SETTINGS_KEYS,
  ...RETIRED_ENV_KEYS,
]) {
  if (TEST_CONNECTION_KEYS.includes(key)) process.env[key] ??= local[key];
  else Reflect.deleteProperty(process.env, key);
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
  test: {
    setupFiles: [EGRESS_SETUP],
    maxWorkers: MAX_TEST_WORKERS,
    projects,
  },
});
