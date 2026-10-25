import type { Capability } from '@openlisten/core';

import type { SettingsTabFields } from '../types.ts';

export function settingsTabCapabilities(form: SettingsTabFields): Capability[] {
  const keys = Object.keys(form.set).length > 0 || form.clear.length > 0;
  const project =
    form.sources !== null || form.brief !== null || form.briefRoutes !== null;
  const needed: Capability[] = [];
  if (keys || !project) needed.push('manage-settings');
  if (project) needed.push('manage-project');
  if (form.briefRoutes !== null) needed.push('manage-routes');
  if (form.sources?.xConsent !== true) return needed;
  return [...new Set<Capability>([...needed, 'manage-settings', 'spend'])];
}
