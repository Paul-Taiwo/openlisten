export class ProviderUnavailableError extends Error {
  constructor(readonly status: number) {
    super(`Provider is unavailable (HTTP ${String(status)})`);
    this.name = 'ProviderUnavailableError';
  }
}
