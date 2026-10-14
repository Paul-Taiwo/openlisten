import 'server-only';

import { loadBootstrapConfig, type Config } from '@openlisten/core';

let config: Config | undefined;

export function serverConfig(): Config {
  config ??= loadBootstrapConfig();
  return config;
}
