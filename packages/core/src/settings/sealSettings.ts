import { encryptBound } from '../crypto/encryptBound.ts';
import { workspaceSettingsContext } from '../crypto/workspaceSettingsContext.ts';
import type { SettingsValues } from '../types.ts';

export function sealSettings(
  values: SettingsValues,
  key: string,
  workspaceId: string,
): string {
  return encryptBound(
    JSON.stringify(values),
    key,
    workspaceSettingsContext(workspaceId),
  );
}
