import { OutputRejectedError } from './outputRejectedError.ts';

export class WebhookGoneError extends OutputRejectedError {
  constructor(status: number) {
    super(status, { cause: null });
    this.name = 'WebhookGoneError';
  }
}
