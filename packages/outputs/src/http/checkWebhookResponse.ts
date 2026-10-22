import {
  DISCORD_WEBHOOK_GONE,
  SLACK_WEBHOOK_GONE,
  WEBHOOK_ERROR_MAX_BYTES,
} from '../constants.ts';
import { discordErrorSchema } from '../schemas.ts';
import { checkOutputResponse } from './checkOutputResponse.ts';
import { readBoundedJson } from './readBoundedJson.ts';
import { WebhookGoneError } from './webhookGoneError.ts';

async function boundedText(response: Response): Promise<string> {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined =
    response.body?.getReader();
  if (reader === undefined) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > WEBHOOK_ERROR_MAX_BYTES) {
      await reader.cancel();
      return '';
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function checkWebhookResponse(
  kind: 'slack' | 'discord',
  response: Response,
): Promise<void> {
  if (
    response.ok ||
    response.status < 400 ||
    response.status >= 500 ||
    response.status === 429
  ) {
    checkOutputResponse(response);
    return;
  }
  let gone: boolean;
  if (kind === 'slack') {
    const error = (await boundedText(response)).trim();
    gone = SLACK_WEBHOOK_GONE.some((code) => code === error);
  } else {
    const body = discordErrorSchema.safeParse(
      await readBoundedJson(response, WEBHOOK_ERROR_MAX_BYTES).catch(
        () => null,
      ),
    );
    gone =
      body.success &&
      DISCORD_WEBHOOK_GONE.some((code) => code === body.data.code);
  }
  if (gone) throw new WebhookGoneError(response.status);
  checkOutputResponse(response);
}
