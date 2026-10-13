export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { loadConfig } = await import('@openlisten/core/config');
    try {
      loadConfig();
    } catch (error) {
      console.error(String(error));
      process.exit(1);
    }
  }
}
