export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { loadConfig } = await import('@openlisten/core/config');
    const { createLogger } = await import('@openlisten/core/logger');
    const { loadPacks } = await import('@openlisten/core/packs');
    try {
      const config = loadConfig();
      await loadPacks(config.REGION_PACKS);
    } catch (error) {
      createLogger({ name: 'web' }).fatal({ err: error }, String(error));
      process.exit(1);
    }
  }
}
