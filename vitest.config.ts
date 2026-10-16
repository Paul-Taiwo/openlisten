import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { defineConfig } from 'vitest/config';

import {
  INFRA_CONFIG_KEYS,
  OPERATOR_CONFIG_KEYS,
  PRICE_CONFIG_KEYS,
  WORKSPACE_CONFIG_KEYS,
} from './packages/core/src/constants.ts';

const TEST_CONNECTION_KEYS = ['DATABASE_URL', 'REDIS_URL'];
const local = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
for (const key of [
  ...INFRA_CONFIG_KEYS,
  ...OPERATOR_CONFIG_KEYS,
  ...PRICE_CONFIG_KEYS,
  ...WORKSPACE_CONFIG_KEYS,
]) {
  if (TEST_CONNECTION_KEYS.includes(key)) process.env[key] ??= local[key];
  else Reflect.deleteProperty(process.env, key);
}

export default defineConfig({
  test: {
    projects: ['apps/*', 'packages/*'],
  },
});
