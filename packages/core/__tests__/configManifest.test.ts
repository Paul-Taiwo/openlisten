import { describe, expect, it } from 'vitest';

import {
  INFRA_CONFIG_KEYS,
  OPERATOR_CONFIG_KEYS,
  PRICE_CONFIG_KEYS,
  SECRET_SETTINGS_KEYS,
  SETTINGS_KEYS,
  WORKSPACE_CONFIG_KEYS,
} from '../src/constants.ts';
import { leftoverEnvKeys } from '../src/config/leftoverEnvKeys.ts';
import { configSchema } from '../src/schemas.ts';

const homes: readonly string[] = [
  ...INFRA_CONFIG_KEYS,
  ...OPERATOR_CONFIG_KEYS,
  ...PRICE_CONFIG_KEYS,
  ...WORKSPACE_CONFIG_KEYS,
];

describe('config key manifest', () => {
  it('gives every config key exactly one home', () => {
    expect([...homes].sort()).toEqual(Object.keys(configSchema.shape).sort());
    expect(new Set(homes).size).toBe(homes.length);
  });

  it('keeps every secret and every stored key out of the operator and env homes', () => {
    const workspace: readonly string[] = [
      ...WORKSPACE_CONFIG_KEYS,
      ...PRICE_CONFIG_KEYS,
    ];
    for (const key of [...SECRET_SETTINGS_KEYS, ...SETTINGS_KEYS])
      expect(workspace).toContain(key);
  });

  it('names every product key left in env, even blank ones, and no infrastructure', () => {
    expect(
      leftoverEnvKeys({
        DATABASE_URL: 'postgres://invented@localhost/db',
        ENCRYPTION_KEY: 'invented',
        BRIEF_TIME: '07:00',
        GITHUB_TOKEN: 'invented',
        HN_HITS_PER_PAGE: '50',
        X_PRICE_PER_POST_READ: '0',
        LLM_MODEL: '',
      }).sort(),
    ).toEqual([
      'BRIEF_TIME',
      'GITHUB_TOKEN',
      'HN_HITS_PER_PAGE',
      'LLM_MODEL',
      'X_PRICE_PER_POST_READ',
    ]);
  });
});
