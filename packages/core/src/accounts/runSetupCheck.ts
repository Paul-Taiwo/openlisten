import type { Logger } from 'pino';

import {
  MISSING_SCHEMA_CODES,
  SETUP_NOTICES,
  SETUP_PAGE_PATH,
} from '../constants.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import type { Db, EnvSource } from '../types.ts';
import { ensureSetupCode } from './ensureSetupCode.ts';

export async function runSetupCheck(
  db: Db,
  env: EnvSource,
  logger: Logger,
  now: Date,
): Promise<void> {
  try {
    const notice = await ensureSetupCode(db, env, now);
    if (notice === null) return;

    logger.warn(
      {
        setupPage: SETUP_PAGE_PATH,
        ...(notice.code === null ? {} : { setupCode: notice.code }),
        ...(notice.issuedAt === null
          ? {}
          : { issuedAt: notice.issuedAt.toISOString() }),
        ...(notice.expiresAt === null
          ? {}
          : { expiresAt: notice.expiresAt.toISOString() }),
        ...(notice.keys.length === 0 ? {} : { keys: notice.keys }),
      },
      SETUP_NOTICES[notice.kind],
    );
  } catch (error) {
    const diagnostic = safeErrorDiagnostic(error);
    if (MISSING_SCHEMA_CODES.some((code) => code === diagnostic.code)) {
      logger.warn(SETUP_NOTICES.notMigrated);
      return;
    }

    logger.error(
      { operation: 'setup.check', ...diagnostic },
      SETUP_NOTICES.failed,
    );
  }
}
