import { decryptBound } from '../crypto/decryptBound.ts';
import { routeContext } from '../crypto/routeContext.ts';
import { webhookOutputSchema } from '../schemas.ts';
import { parseJson } from '../settings/parseJson.ts';

export function openWebhookOutput(
  route: { id: string; outputConfig: string },
  key: string,
  workspaceId: string,
): string | null {
  try {
    const parsed = webhookOutputSchema.safeParse(
      parseJson(
        decryptBound(
          route.outputConfig,
          key,
          routeContext(workspaceId, route.id),
        ),
      ),
    );
    return parsed.success ? parsed.data.webhookUrl : null;
  } catch {
    return null;
  }
}
