import { decryptSecret, type Logger, type Route } from '@openlisten/core';
import { outputConfigSchema, type OutputConfig } from '@openlisten/outputs';

export function readRouteOutput(
  route: Route,
  key: string,
  logger: Logger,
): OutputConfig | null {
  try {
    return outputConfigSchema.parse(
      JSON.parse(decryptSecret(route.outputConfig, key)),
    );
  } catch {
    logger.error(
      { routeId: route.id },
      'Route output config cannot be decrypted or read; route skipped',
    );
    return null;
  }
}
