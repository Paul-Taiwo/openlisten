export class WorkStoppedError extends Error {
  constructor() {
    super('Work stopped before its next request');
    this.name = 'WorkStoppedError';
  }
}
