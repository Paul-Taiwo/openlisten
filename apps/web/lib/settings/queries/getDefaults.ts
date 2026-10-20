import 'server-only';

import {
  operatorConfig,
  readSettings,
  timeZones,
  type WorkspaceContext,
} from '@openlisten/core';

import { CAP_DEFAULT_KEYS, DEFAULTS_KEYS } from '../../constants.ts';
import { serverConfig } from '../../server/serverConfig.ts';
import { serverDb } from '../../server/serverDb.ts';
import type { DefaultsData, ReadyConfig } from '../../types.ts';
import { defaultsLimitHelp } from '../defaultsLimitHelp.ts';

export async function getDefaults(
  context: WorkspaceContext,
  { config, limits }: ReadyConfig,
): Promise<DefaultsData> {
  const stored = await readSettings(
    serverDb(),
    serverConfig().ENCRYPTION_KEY,
    context.workspaceId,
  );
  const saved = stored.status === 'ok' ? stored.options : {};
  const options = Object.fromEntries(
    DEFAULTS_KEYS.flatMap((key) => {
      const value = saved[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );
  const effective = Object.fromEntries(
    DEFAULTS_KEYS.map((key) => [key, String(config[key])]),
  );
  const operator = await operatorConfig(serverDb(), process.env);
  const inherited =
    operator.status === 'ok'
      ? Object.fromEntries(
          CAP_DEFAULT_KEYS.map((key) => [key, String(operator.config[key])]),
        )
      : {};
  return {
    revision: stored.revision,
    values: { ...effective, ...options },
    effective,
    inherited,
    stored: DEFAULTS_KEYS.filter((key) => options[key] !== undefined),
    limitHelp: defaultsLimitHelp(limits),
    zones: timeZones(),
  };
}
