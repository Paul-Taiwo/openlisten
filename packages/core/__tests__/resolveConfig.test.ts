import { describe, expect, it } from 'vitest';

import { limitViolations } from '../src/config/limitViolations.ts';
import { resolveConfig } from '../src/config/resolveConfig.ts';
import { adminLimitsSchema, adminSettingsSchema } from '../src/schemas.ts';
import type { AdminSettings } from '../src/types.ts';

const ENV = {
  DATABASE_URL: 'postgres://invented@localhost:5432/invented',
  REDIS_URL: 'redis://localhost:6379',
  LLM_PROVIDER: 'openai',
  X_MONTHLY_CAP_USD: '999',
  GITHUB_TOKEN: 'env-token',
};

const NONE = adminSettingsSchema.parse({});

function adminSettingsWith(
  values: AdminSettings['values'],
  limits: AdminSettings['limits'] = {},
): AdminSettings {
  return { values, limits, plans: {}, signup: {} };
}

function resolved(
  env: Parameters<typeof resolveConfig>[0],
  settings: AdminSettings,
  options: Parameters<typeof resolveConfig>[2],
  secrets: Parameters<typeof resolveConfig>[3],
  plan: Parameters<typeof resolveConfig>[4] = 'unlimited',
) {
  const result = resolveConfig(env, settings, options, secrets, plan);
  if (result.status !== 'ok') throw new Error(result.problems.join(', '));
  return result;
}

describe('resolveConfig plans', () => {
  it('lifts poll intervals to the free plan floor and leaves unlimited alone', () => {
    const options = {
      POLL_INTERVAL_MINUTES: '10',
      X_POLL_INTERVAL_MINUTES: '10',
    };
    expect(resolved(ENV, NONE, options, {}).config.POLL_INTERVAL_MINUTES).toBe(
      10,
    );
    const free = resolved(ENV, NONE, options, {}, 'free');
    expect(free.config.POLL_INTERVAL_MINUTES).toBe(60);
    expect(free.config.X_POLL_INTERVAL_MINUTES).toBe(60);
    expect(free.limits.POLL_INTERVAL_FLOOR_MINUTES).toBe(60);
    expect(free.plan).toMatchObject({ maxProjects: 1, maxKeywords: 10 });
    expect(resolved(ENV, NONE, options, {}).plan).toBeNull();
  });

  it('uses the admin plan limits and keeps a higher admin floor', () => {
    const settings: AdminSettings = {
      ...adminSettingsWith({}, { POLL_INTERVAL_FLOOR_MINUTES: 90 }),
      plans: { free: { pollFloorMinutes: 30, maxKeywords: 25 } },
    };
    const free = resolved(ENV, settings, {}, {}, 'free');
    expect(free.limits.POLL_INTERVAL_FLOOR_MINUTES).toBe(90);
    expect(free.plan).toMatchObject({ maxKeywords: 25, pollFloorMinutes: 30 });
  });
});

describe('resolveConfig', () => {
  it('takes only infrastructure from env and ignores product keys there', () => {
    const { config } = resolved(ENV, NONE, {}, {});
    expect(config.DATABASE_URL).toBe(ENV.DATABASE_URL);
    expect(config.LLM_PROVIDER).toBe('ollama');
    expect(config.X_MONTHLY_CAP_USD).toBe(10);
    expect(config.GITHUB_TOKEN).toBeUndefined();
  });

  it('layers prices workspace first, then admin, then the code default', () => {
    expect(resolved(ENV, NONE, {}, {}).config.X_PRICE_PER_POST_READ).toBe(
      0.005,
    );
    expect(
      resolved(
        ENV,
        adminSettingsWith({ X_PRICE_PER_POST_READ: '0.004' }),
        {},
        {},
      ).config.X_PRICE_PER_POST_READ,
    ).toBe(0.004);
    expect(
      resolved(
        ENV,
        adminSettingsWith({ X_PRICE_PER_POST_READ: '0.004' }),
        { X_PRICE_PER_POST_READ: '0' },
        {},
      ).config.X_PRICE_PER_POST_READ,
    ).toBe(0);
    expect(
      resolved(ENV, NONE, {}, {}).config.LLM_PRICE_INPUT_PER_MTOK,
    ).toBeUndefined();
  });

  it('caps values above an admin maximum and lifts intervals to the floor', () => {
    const { config } = resolved(
      ENV,
      adminSettingsWith(
        {},
        {
          X_MONTHLY_CAP_MAX_USD: 20,
          POLL_INTERVAL_FLOOR_MINUTES: 15,
          BRIEF_MAX_MENTIONS_LIMIT: 40,
        },
      ),
      {
        X_MONTHLY_CAP_USD: '50',
        POLL_INTERVAL_MINUTES: '5',
        X_SURGE_POLL_INTERVAL_MINUTES: '5',
        BRIEF_MAX_MENTIONS: '100',
      },
      {},
    );
    expect(config.X_MONTHLY_CAP_USD).toBe(20);
    expect(config.POLL_INTERVAL_MINUTES).toBe(15);
    expect(config.X_SURGE_POLL_INTERVAL_MINUTES).toBe(15);
    expect(config.BRIEF_MAX_MENTIONS).toBe(40);
  });

  it('makes a Jev model outside the admin list invalid instead of swapping it', () => {
    expect(
      resolveConfig(
        ENV,
        adminSettingsWith({}, { JEV_MODELS: ['jev-2.0.0'] }),
        {},
        {},
        'unlimited',
      ),
    ).toEqual({
      status: 'invalid',
      problems: ['JEV_MODEL'],
    });
  });

  it('reports the keys of an invalid stored value', () => {
    expect(
      resolveConfig(
        ENV,
        NONE,
        { BRIEF_TIMEZONE: 'Mars/Olympus' },
        {},
        'unlimited',
      ),
    ).toEqual({ status: 'invalid', problems: ['BRIEF_TIMEZONE'] });
  });
});

describe('limitViolations', () => {
  const limits = adminLimitsSchema.parse({
    X_MONTHLY_CAP_MAX_USD: 20,
    POLL_INTERVAL_FLOOR_MINUTES: 15,
  });

  it('names values above a maximum, below a floor or outside the model list', () => {
    expect(
      limitViolations(
        { X_MONTHLY_CAP_USD: 21, X_POLL_INTERVAL_MINUTES: 10, JEV_MODEL: 'x' },
        limits,
      ),
    ).toEqual(['X_MONTHLY_CAP_USD', 'X_POLL_INTERVAL_MINUTES', 'JEV_MODEL']);
  });

  it('accepts values exactly at a limit', () => {
    expect(
      limitViolations(
        { X_MONTHLY_CAP_USD: 20, X_POLL_INTERVAL_MINUTES: 15 },
        limits,
      ),
    ).toEqual([]);
  });
});
