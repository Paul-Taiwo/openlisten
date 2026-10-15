import {
  decryptBound,
  routeContext,
  type Logger,
  type Route,
} from '@openlisten/core';
import { outputConfigSchema } from '../schemas.ts';
import type { OutputConfig } from '../types.ts';

export function readRouteOutput(
  route: Route,
  key: string,
  workspaceId: string,
  logger: Logger,
): OutputConfig | null {
  try {
    return outputConfigSchema.parse(
      JSON.parse(
        decryptBound(
          route.outputConfig,
          key,
          routeContext(workspaceId, route.id),
        ),
      ),
    );
  } catch {
    logger.error(
      { routeId: route.id },
      'Route output config cannot be decrypted or read; route skipped',
    );
    return null;
  }
}
