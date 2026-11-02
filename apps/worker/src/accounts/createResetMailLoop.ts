import { safeErrorDiagnostic } from '@openlisten/core';
import type { Logger } from '@openlisten/core';

export function createResetMailLoop(
  pass: () => Promise<void>,
  logger: Logger,
  intervalMs: number,
) {
  let active: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (stopped || active !== null) return;
    active = pass()
      .catch((error: unknown) => {
        logger.error(
          { operation: 'account.reset-mail', ...safeErrorDiagnostic(error) },
          'Password reset email pass failed',
        );
      })
      .finally(() => {
        active = null;
      });
  };
  const timer = setInterval(tick, intervalMs);
  return {
    tick,
    async stop() {
      stopped = true;
      clearInterval(timer);
      await active;
    },
  };
}
