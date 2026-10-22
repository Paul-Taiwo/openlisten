import { describe, expect, it } from 'vitest';

import { checkWebhookResponse } from '../src/http/checkWebhookResponse.ts';
import { OutputRejectedError, WebhookGoneError } from '../src/index.ts';
import { jsonResponse } from './helpers.ts';

async function rejection(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof Error)) throw new Error('expected a rejection');
  return error;
}

describe('checkWebhookResponse', () => {
  it('recognises Slack’s documented gone-webhook errors', async () => {
    for (const body of ['no_service', 'invalid_token', 'channel_is_archived'])
      expect(
        await rejection(
          checkWebhookResponse('slack', new Response(body, { status: 404 })),
        ),
      ).toBeInstanceOf(WebhookGoneError);
  });

  it('keeps other Slack rejections as ordinary rejections', async () => {
    const error = await rejection(
      checkWebhookResponse(
        'slack',
        new Response('invalid_payload', { status: 400 }),
      ),
    );
    expect(error).toBeInstanceOf(OutputRejectedError);
    expect(error).not.toBeInstanceOf(WebhookGoneError);
  });

  it('recognises Discord’s unknown webhook, unknown channel and invalid token codes only', async () => {
    for (const code of [10015, 10003, 50027])
      expect(
        await rejection(
          checkWebhookResponse(
            'discord',
            jsonResponse({ code, message: 'x' }, 404),
          ),
        ),
      ).toBeInstanceOf(WebhookGoneError);
    for (const response of [
      jsonResponse({ code: 50013, message: 'Missing Permissions' }, 403),
      new Response('<html>not found</html>', { status: 404 }),
    ])
      expect(
        await rejection(checkWebhookResponse('discord', response)),
      ).not.toBeInstanceOf(WebhookGoneError);
  });

  it('passes success through and keeps server errors retryable', async () => {
    await checkWebhookResponse('slack', new Response('ok', { status: 200 }));
    const error = await rejection(
      checkWebhookResponse(
        'slack',
        new Response('no_service', { status: 503 }),
      ),
    );
    expect(error).not.toBeInstanceOf(OutputRejectedError);
  });
});
