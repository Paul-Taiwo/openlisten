import 'server-only';

import type { Capability } from '@openlisten/core';

import type { ActionContext, ScopeTarget } from '../types.ts';
import { authorizedScope } from './authorizedScope.ts';
import { adminSettingsHealthy } from './adminSettingsHealthy.ts';

export async function actionScope(
  capabilities: Capability[],
  target: ScopeTarget,
): Promise<ActionContext | null> {
  const context = await authorizedScope(capabilities, target);
  return context !== null && (await adminSettingsHealthy()) ? context : null;
}
