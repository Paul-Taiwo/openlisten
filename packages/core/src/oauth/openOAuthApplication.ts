import { decryptBound } from '../crypto/decryptBound.ts';
import { oauthApplicationContext } from '../crypto/oauthApplicationContext.ts';
import { oauthApplicationSecretsSchema } from '../schemas.ts';
import { parseJson } from '../settings/parseJson.ts';
import type { OAuthApplicationSecrets, OAuthProvider } from '../types.ts';

export function openOAuthApplication(
  row: { id: string; provider: OAuthProvider; secrets: string },
  key: string,
): OAuthApplicationSecrets | null {
  try {
    const parsed = oauthApplicationSecretsSchema.safeParse(
      parseJson(
        decryptBound(
          row.secrets,
          key,
          oauthApplicationContext(row.provider, row.id),
        ),
      ),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
