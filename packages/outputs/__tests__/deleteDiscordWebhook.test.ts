import { describe, expect, it, vi } from 'vitest';

import {
  deleteDiscordWebhook,
  OutputRejectedError,
  ProviderUnavailableError,
} from '../src/index.ts';
import { clock, jsonResponse } from './helpers.ts';

function stub(response: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>((input, init = {}) => {
    calls.push({
      url: input instanceof Request ? input.url : input.toString(),
      init,
    });
    return Promise.resolve(response());
  });
  return { fetch, calls };
}

const options = (fetch: typeof globalThis.fetch) => ({
  fetch,
  now: clock,
  timeoutMs: 1000,
});

async function rejection(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof Error)) throw new Error('expected a rejection');
  return error;
}

describe('deleteDiscordWebhook', () => {
  it('deletes the exact owned webhook and reports it deleted', async () => {
    const { fetch, calls } = stub(() => new Response(null, { status: 204 }));
    expect(
      await deleteDiscordWebhook('1234', 'invented-token', options(fetch)),
    ).toBe('deleted');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      'https://discord.com/api/v10/webhooks/1234/invented-token',
    );
    expect(calls[0]?.init).toMatchObject({
      method: 'DELETE',
      redirect: 'error',
    });
  });

  it('treats only Unknown Webhook (10015) on a 404 as already absent', async () => {
    const absent = stub(() =>
      jsonResponse({ message: 'Unknown Webhook', code: 10015 }, 404),
    );
    expect(
      await deleteDiscordWebhook(
        '1234',
        'invented-token',
        options(absent.fetch),
      ),
    ).toBe('absent');
    for (const response of [
      () => jsonResponse({ message: 'Unknown Channel', code: 10003 }, 404),
      () => new Response('<html>not found</html>', { status: 404 }),
      () =>
        jsonResponse({ message: 'Invalid Webhook Token', code: 50027 }, 401),
    ]) {
      const { fetch } = stub(response);
      expect(
        await rejection(
          deleteDiscordWebhook('1234', 'invented-token', options(fetch)),
        ),
      ).toBeInstanceOf(OutputRejectedError);
    }
  });

  it('reports rate limits and server errors as unavailable', async () => {
    for (const status of [429, 503]) {
      const { fetch } = stub(() => new Response('busy', { status }));
      expect(
        await rejection(
          deleteDiscordWebhook('1234', 'invented-token', options(fetch)),
        ),
      ).toBeInstanceOf(ProviderUnavailableError);
    }
  });

  it('refuses an id or token outside the Discord format without a request', async () => {
    const { fetch, calls } = stub(() => new Response(null, { status: 204 }));
    await rejection(deleteDiscordWebhook('12/34', 'token', options(fetch)));
    await rejection(deleteDiscordWebhook('1234', '../x', options(fetch)));
    expect(calls).toEqual([]);
  });
});
