export class LeaseLostError extends Error {
  constructor(sourceId: string) {
    super(`Poll of source ${sourceId} lost its lease; results discarded`);
    this.name = 'LeaseLostError';
  }
}
