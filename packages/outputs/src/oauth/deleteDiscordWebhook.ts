import {
  DISCORD_ERROR_MAX_BYTES,
  DISCORD_UNKNOWN_WEBHOOK,
  DISCORD_WEBHOOK_API,
} from '../constants.ts';
import { fetchOutput } from '../http/fetchOutput.ts';
import { OutputRejectedError } from '../http/outputRejectedError.ts';
import { ProviderUnavailableError } from '../http/providerUnavailableError.ts';
import { readBoundedJson } from '../http/readBoundedJson.ts';
import {
  discordErrorSchema,
  discordWebhookIdSchema,
  discordWebhookTokenSchema,
} from '../schemas.ts';
import type { OutputOptions } from '../types.ts';

export async function deleteDiscordWebhook(
  webhookId: string,
  webhookToken: string,
  options: OutputOptions,
): Promise<'deleted' | 'absent'> {
  const id = discordWebhookIdSchema.parse(webhookId);
  const token = discordWebhookTokenSchema.parse(webhookToken);
  const response = await fetchOutput(
    `${DISCORD_WEBHOOK_API}${encodeURIComponent(id)}/${encodeURIComponent(token)}`,
    { method: 'DELETE' },
    options,
  );
  if (response.status === 204) return 'deleted';
  if (response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw new ProviderUnavailableError(response.status);
  }
  if (response.status === 404) {
    const body = discordErrorSchema.safeParse(
      await readBoundedJson(response, DISCORD_ERROR_MAX_BYTES).catch(
        () => null,
      ),
    );
    if (body.success && body.data.code === DISCORD_UNKNOWN_WEBHOOK)
      return 'absent';
  } else await response.body?.cancel();
  throw new OutputRejectedError(response.status, { cause: null });
}
