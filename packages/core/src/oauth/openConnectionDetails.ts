import { decryptBound } from '../crypto/decryptBound.ts';
import { destinationDetailsContext } from '../crypto/destinationDetailsContext.ts';
import { connectionDetailsSchema } from '../schemas.ts';
import { parseJson } from '../settings/parseJson.ts';
import type { ConnectionDetails, OAuthProvider } from '../types.ts';

export function openConnectionDetails(
  connection: {
    id: string;
    projectId: string;
    provider: OAuthProvider;
    details: string;
  },
  key: string,
  workspaceId: string,
): ConnectionDetails | null {
  try {
    const parsed = connectionDetailsSchema.safeParse(
      parseJson(
        decryptBound(
          connection.details,
          key,
          destinationDetailsContext(
            workspaceId,
            connection.projectId,
            connection.provider,
            connection.id,
          ),
        ),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
