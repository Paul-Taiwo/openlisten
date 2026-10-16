import type {
  BudgetProvider,
  CapRule,
  Config,
  OperatorLimits,
} from '../types.ts';

export function capRule(
  provider: BudgetProvider,
  config: Config,
  limits: OperatorLimits,
): CapRule {
  return provider === 'x'
    ? {
        defaultUsd: config.X_MONTHLY_CAP_USD,
        maxUsd: limits.X_MONTHLY_CAP_MAX_USD,
      }
    : {
        defaultUsd: config.LLM_MONTHLY_BUDGET_USD,
        maxUsd: limits.LLM_MONTHLY_BUDGET_MAX_USD,
      };
}
