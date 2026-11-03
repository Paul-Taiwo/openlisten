import { DEFAULT_PLAN_LIMITS } from '../constants.ts';
import type { AdminSettings, PlanId, PlanLimits } from '../types.ts';

export function planLimits(
  plan: PlanId,
  settings: AdminSettings,
): PlanLimits | null {
  if (plan === 'unlimited') return null;
  return { ...DEFAULT_PLAN_LIMITS[plan], ...settings.plans[plan] };
}
