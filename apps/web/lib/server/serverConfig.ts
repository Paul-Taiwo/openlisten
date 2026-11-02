import 'server-only';

import { loadBootstrapConfig, type InfraConfig } from '@openlisten/core';

let config: InfraConfig | undefined;

export function serverConfig(): InfraConfig {
  config ??= loadBootstrapConfig();
  return config;
}
