import { ROUTES_PER_PROJECT_MAX } from '../constants.ts';

export class RouteLimitError extends Error {
  constructor(readonly projectId: string) {
    super(
      `Project already has ${String(ROUTES_PER_PROJECT_MAX)} routes, the most allowed`,
    );
    this.name = 'RouteLimitError';
  }
}
