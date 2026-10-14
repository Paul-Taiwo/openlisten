import 'server-only';

import { loadConfig, type Config } from '@openlisten/core';

let config: Config | undefined;

export function serverConfig(): Config {
  config ??= loadConfig();
  return config;
}
