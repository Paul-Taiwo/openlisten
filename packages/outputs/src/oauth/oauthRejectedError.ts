import type { OAuthRejection } from '../types.ts';

export class OAuthRejectedError extends Error {
  constructor(readonly reason: OAuthRejection) {
    super(`Provider rejected the ${reason}`);
    this.name = 'OAuthRejectedError';
  }
}
