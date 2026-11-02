import { SECRET_SETTINGS_KEYS } from '../constants.ts';
import { workspaceOptionsSchema, workspaceSecretsSchema } from '../schemas.ts';
import type { SettingsValues, SplitSettings } from '../types.ts';

export function splitSettings(values: SettingsValues): SplitSettings | null {
  const entries = Object.entries(values);
  const secret = (name: string) =>
    SECRET_SETTINGS_KEYS.some((key) => key === name);
  const secrets = workspaceSecretsSchema.safeParse(
    Object.fromEntries(entries.filter(([name]) => secret(name))),
  );
  const options = workspaceOptionsSchema.safeParse(
    Object.fromEntries(entries.filter(([name]) => !secret(name))),
  );
  return secrets.success && options.success
    ? { secrets: secrets.data, options: options.data }
    : null;
}
