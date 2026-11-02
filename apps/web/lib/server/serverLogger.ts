import 'server-only';

import { createLogger, type Logger } from '@openlisten/core';

import { serverConfig } from './serverConfig.ts';

let logger: Logger | undefined;

export function serverLogger(): Logger {
  logger ??= createLogger({
    name: 'web',
    level: serverConfig().LOG_LEVEL,
    format: serverConfig().LOG_FORMAT,
  });
  return logger;
}
