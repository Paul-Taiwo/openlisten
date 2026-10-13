import type { BudgetProvider } from '../types.ts';

export function counterKey(
  projectId: string,
  provider: BudgetProvider,
  month: string,
) {
  return `budget:${projectId}:${provider}:${month}`;
}
