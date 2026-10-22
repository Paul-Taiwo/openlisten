import { decryptBound } from '../crypto/decryptBound.ts';
import { oauthIntentContext } from '../crypto/oauthIntentContext.ts';
import { oauthIntentPayloadSchema } from '../schemas.ts';
import { parseJson } from '../settings/parseJson.ts';
import type { OAuthIntentPayload } from '../types.ts';

export function openOAuthIntent(
  row: { id: string; projectId: string; payload: string },
  key: string,
): OAuthIntentPayload | null {
  try {
    const parsed = oauthIntentPayloadSchema.safeParse(
      parseJson(
        decryptBound(
          row.payload,
          key,
          oauthIntentContext(row.id, row.projectId),
        ),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
