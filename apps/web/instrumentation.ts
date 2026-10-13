export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { loadConfig } = await import('@openlisten/core/config');
    const { createLogger } = await import('@openlisten/core/logger');
    try {
      loadConfig();
    } catch (error) {
      createLogger({ name: 'web' }).fatal({ err: error }, String(error));
      process.exit(1);
    }
  }
}
