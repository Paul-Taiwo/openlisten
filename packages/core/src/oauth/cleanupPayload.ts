import type { CleanupPayload, StagedConnection } from '../types.ts';

export function cleanupPayload(
  staged: StagedConnection,
): CleanupPayload | null {
  if (staged.provider === 'discord')
    return {
      operation: 'discord-webhook-delete',
      webhookId: staged.webhookId,
      webhookToken: staged.webhookToken,
    };
  if (staged.provider === 'slack' && staged.configurationUrl !== null)
    return {
      operation: 'slack-manual',
      configurationUrl: staged.configurationUrl,
    };
  return null;
}
