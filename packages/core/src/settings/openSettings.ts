import { decryptBound } from '../crypto/decryptBound.ts';
import { workspaceSettingsContext } from '../crypto/workspaceSettingsContext.ts';
import { settingsValuesSchema } from '../schemas.ts';
import type { SettingsValues } from '../types.ts';

export function openSettings(
  value: string,
  key: string,
  workspaceId: string,
): SettingsValues | null {
  try {
    const parsed = settingsValuesSchema.safeParse(
      JSON.parse(
        decryptBound(value, key, workspaceSettingsContext(workspaceId)),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
