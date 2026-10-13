import type { BudgetProvider } from '../types.ts';

export class BudgetExceededError extends Error {
  constructor(
    readonly provider: BudgetProvider,
    readonly capUsd: number,
  ) {
    super(`Monthly ${provider} budget of $${String(capUsd)} would be exceeded`);
    this.name = 'BudgetExceededError';
  }
}
