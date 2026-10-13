export type BudgetProvider = 'x' | 'llm';

export interface BudgetStatus {
  capUsd: number;
  spentUsd: number;
  warning: boolean;
  exhausted: boolean;
}

export interface BudgetReservation {
  settle(actualUsd: number, queryKey: string): Promise<BudgetStatus>;
  release(): Promise<void>;
}

export interface BudgetGuard {
  reserve(worstCaseUsd: number): Promise<BudgetReservation>;
}

export class BudgetExceededError extends Error {
  constructor(
    readonly provider: BudgetProvider,
    readonly capUsd: number,
  ) {
    super(`Monthly ${provider} budget of $${String(capUsd)} would be exceeded`);
    this.name = 'BudgetExceededError';
  }
}
