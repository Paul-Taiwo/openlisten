import { decryptBound } from '../crypto/decryptBound.ts';
import { workspaceSettingsContext } from '../crypto/workspaceSettingsContext.ts';
import { workspaceSecretsSchema } from '../schemas.ts';
import type { WorkspaceSecrets } from '../types.ts';
import { parseJson } from './parseJson.ts';

export function openSecrets(
  value: string,
  key: string,
  workspaceId: string,
): WorkspaceSecrets | null {
  try {
    const parsed = workspaceSecretsSchema.safeParse(
      parseJson(
        decryptBound(value, key, workspaceSettingsContext(workspaceId)),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
