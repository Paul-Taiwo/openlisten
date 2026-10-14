import type { BudgetProvider, Config } from '@openlisten/core';

export function envCap(provider: BudgetProvider, config: Config): number {
  return provider === 'x'
    ? config.X_MONTHLY_CAP_USD
    : config.LLM_MONTHLY_BUDGET_USD;
}
