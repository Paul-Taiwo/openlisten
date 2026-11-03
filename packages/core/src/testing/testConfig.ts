import { testEnv } from './testEnv.ts';
import { resolveConfig } from '../config/resolveConfig.ts';
import { adminSettingsSchema } from '../schemas.ts';
import { splitSettings } from '../settings/splitSettings.ts';
import type { EnvSource, LimitedConfig, SettingsValues } from '../types.ts';

export function testConfig(
  values: SettingsValues = {},
  env: EnvSource = testEnv(),
): LimitedConfig {
  const split = splitSettings(values);
  const resolved =
    split === null
      ? null
      : resolveConfig(
          env,
          adminSettingsSchema.parse({}),
          split.options,
          split.secrets,
          'unlimited',
        );
  if (resolved?.status !== 'ok')
    throw new Error('Invented test settings are invalid');
  return { config: resolved.config, limits: resolved.limits };
}
