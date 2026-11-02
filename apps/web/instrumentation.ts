export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { leftoverEnvKeys, loadBootstrapConfig } =
      await import('@openlisten/core/config');
    const { createLogger } = await import('@openlisten/core/logger');
    const { ENV_KEYS_UNUSED } = await import('./lib/constants.ts');
    const logger = createLogger({ name: 'web' });
    try {
      loadBootstrapConfig();
    } catch (error) {
      logger.fatal({ err: error }, String(error));
      process.exit(1);
    }
    const ignored = leftoverEnvKeys(process.env);
    if (ignored.length > 0) logger.warn({ keys: ignored }, ENV_KEYS_UNUSED);

    const { createDb, runRecoveryCheck, runSetupCheck } =
      await import('@openlisten/core');
    const db = createDb(loadBootstrapConfig().DATABASE_URL);
    try {
      await runSetupCheck(db, process.env, logger, new Date());
      await runRecoveryCheck(db, process.env, logger, new Date());
    } finally {
      await db.$client.end();
    }
  }
}
