import { DEFAULT_PLAN_LIMITS } from '../constants.ts';
import type {
  AdminSettings,
  LimitedPlanId,
  PlanId,
  PlanLimits,
} from '../types.ts';

export function planLimits(
  plan: LimitedPlanId,
  settings: AdminSettings,
): PlanLimits;
export function planLimits(
  plan: PlanId,
  settings: AdminSettings,
): PlanLimits | null;
export function planLimits(
  plan: PlanId,
  settings: AdminSettings,
): PlanLimits | null {
  if (plan === 'unlimited') return null;
  return { ...DEFAULT_PLAN_LIMITS[plan], ...settings.plans[plan] };
}
