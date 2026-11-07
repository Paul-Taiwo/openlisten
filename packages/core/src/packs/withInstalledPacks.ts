import type { AdminSettings } from '../types.ts';
import { packCodes } from './packCodes.ts';

export async function withInstalledPacks(
  settings: AdminSettings,
): Promise<AdminSettings> {
  if (settings.values.REGION_PACKS !== undefined) return settings;
  return {
    ...settings,
    values: {
      ...settings.values,
      REGION_PACKS: (await packCodes()).join(','),
    },
  };
}
