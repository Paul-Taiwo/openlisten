import type { Logger } from 'pino';

import {
  MISSING_SCHEMA_CODES,
  RECOVERY_NOTICES,
  RECOVERY_PAGE_PATH,
} from '../constants.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import type { Db, EnvSource } from '../types.ts';
import { ensureRecoveryCode } from './ensureRecoveryCode.ts';

export async function runRecoveryCheck(
  db: Db,
  env: EnvSource,
  logger: Logger,
  now: Date,
): Promise<void> {
  try {
    const notice = await ensureRecoveryCode(db, env, now);
    if (notice === null) return;
    logger.warn(
      {
        recoveryPage: RECOVERY_PAGE_PATH,
        ...(notice.version === null ? {} : { version: notice.version }),
        ...(notice.code === null ? {} : { recoveryCode: notice.code }),
        ...(notice.expiresAt === null
          ? {}
          : { expiresAt: notice.expiresAt.toISOString() }),
      },
      RECOVERY_NOTICES[notice.kind],
    );
  } catch (error) {
    const diagnostic = safeErrorDiagnostic(error);
    if (MISSING_SCHEMA_CODES.some((code) => code === diagnostic.code)) {
      logger.warn(RECOVERY_NOTICES.notMigrated);
      return;
    }
    logger.error(
      { operation: 'recovery.check', ...diagnostic },
      RECOVERY_NOTICES.failed,
    );
  }
}
