import { describe, expect, it } from 'vitest';

import {
  exchangeDiscordCode,
  exchangeLinearCode,
  exchangeSlackCode,
  OAuthRejectedError,
} from '../src/index.ts';
import { clock, jsonResponse, recordingFetch } from './helpers.ts';

const exchange = {
  clientId: 'invented-client',
  clientSecret: 'invented-secret',
  code: 'invented-code',
  redirectUri: 'https://listen.example.test/api/destinations/oauth/x/callback',
};
const options = (fetch: typeof globalThis.fetch) => ({
  fetch,
  now: clock,
  timeoutMs: 1000,
});
const basic = `Basic ${Buffer.from('invented-client:invented-secret').toString('base64')}`;

const slackOk = {
  ok: true,
  scope: 'incoming-webhook',
  team: { id: 'T1', name: 'Northwind HQ' },
  incoming_webhook: {
    channel: '#zuripay-alerts',
    channel_id: 'C1',
    configuration_url: 'https://northwind.slack.com/services/B1',
    url: 'https://hooks.slack.com/services/T1/B1/invented',
  },
};
const discordOk = {
  access_token: 'invented-access',
  token_type: 'Bearer',
  expires_in: 604800,
  refresh_token: 'invented-refresh',
  scope: 'webhook.incoming',
  webhook: {
    id: '1234',
    token: 'invented-webhook-token',
    channel_id: '55',
    guild_id: '66',
    name: 'Openlisten',
    url: 'https://discord.com/api/webhooks/1234/invented-webhook-token',
  },
};
const linearOk = {
  access_token: 'invented-access',
  refresh_token: 'invented-refresh',
  token_type: 'Bearer',
  expires_in: 86399,
  scope: 'read,issues:create',
};

async function rejection(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof Error)) throw new Error('expected a rejection');
  return error;
}

describe('exchangeSlackCode', () => {
  it('posts the code with client authentication and returns the webhook grant', async () => {
    const { fetch, calls } = recordingFetch(() => jsonResponse(slackOk));
    expect(await exchangeSlackCode(exchange, options(fetch))).toEqual({
      webhookUrl: 'https://hooks.slack.com/services/T1/B1/invented',
      channelId: 'C1',
      channelName: '#zuripay-alerts',
      teamId: 'T1',
      teamName: 'Northwind HQ',
      configurationUrl: 'https://northwind.slack.com/services/B1',
    });
    expect(calls[0]?.url.toString()).toBe(
      'https://slack.com/api/oauth.v2.access',
    );
    expect(calls[0]?.init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: basic },
    });
    expect(calls[0]?.body).toEqual({
      code: 'invented-code',
      redirect_uri: exchange.redirectUri,
    });
  });

  it('separates a rejected grant from a rejected client', async () => {
    for (const [error, reason] of [
      ['invalid_code', 'grant'],
      ['bad_client_secret', 'client'],
    ] as const) {
      const { fetch } = recordingFetch(() =>
        jsonResponse({ ok: false, error }),
      );
      const caught = await rejection(
        exchangeSlackCode(exchange, options(fetch)),
      );
      expect(caught).toBeInstanceOf(OAuthRejectedError);
      expect(caught).toMatchObject({ reason });
    }
  });

  it('treats internal, fatal and unlisted Slack errors as unknown outcomes, not refusals', async () => {
    for (const error of [
      'internal_error',
      'fatal_error',
      'invented_new_error',
    ]) {
      const { fetch } = recordingFetch(() =>
        jsonResponse({ ok: false, error }),
      );
      const caught = await rejection(
        exchangeSlackCode(exchange, options(fetch)),
      );
      expect(caught).not.toBeInstanceOf(OAuthRejectedError);
      expect(caught.message).not.toContain(error);
    }
  });

  it('refuses a webhook outside hooks.slack.com/services or a missing scope', async () => {
    for (const body of [
      {
        ...slackOk,
        incoming_webhook: {
          ...slackOk.incoming_webhook,
          url: 'https://evil.example.test/services/T1/B1/x',
        },
      },
      { ...slackOk, scope: 'chat:write' },
    ]) {
      const { fetch } = recordingFetch(() => jsonResponse(body));
      const caught = await rejection(
        exchangeSlackCode(exchange, options(fetch)),
      );
      expect(caught).not.toBeInstanceOf(OAuthRejectedError);
    }
  });

  it('drops a configuration link that is not a plain Slack services page', async () => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({
        ...slackOk,
        incoming_webhook: {
          ...slackOk.incoming_webhook,
          configuration_url:
            'https://northwind.slack.com/services/B1?redirect=https://evil.example.test',
        },
      }),
    );
    expect(
      (await exchangeSlackCode(exchange, options(fetch))).configurationUrl,
    ).toBeNull();
  });

  it('treats server errors and oversized bodies as unknown outcomes, without echoing the body', async () => {
    const { fetch: failing } = recordingFetch(() =>
      jsonResponse({ ok: false, error: 'invented-body-sentinel' }, 503),
    );
    const server = await rejection(
      exchangeSlackCode(exchange, options(failing)),
    );
    expect(server).not.toBeInstanceOf(OAuthRejectedError);
    expect(server.message).not.toContain('invented-body-sentinel');
    const { fetch: huge } = recordingFetch(
      () => new Response('x'.repeat(70_000), { status: 200 }),
    );
    expect(
      (await rejection(exchangeSlackCode(exchange, options(huge)))).message,
    ).toBe('Provider response is too large');
  });
});

describe('exchangeDiscordCode', () => {
  it('returns the webhook it created, with its id and token', async () => {
    const { fetch, calls } = recordingFetch(() => jsonResponse(discordOk));
    expect(await exchangeDiscordCode(exchange, options(fetch))).toEqual({
      webhookUrl:
        'https://discord.com/api/webhooks/1234/invented-webhook-token',
      webhookId: '1234',
      webhookToken: 'invented-webhook-token',
      channelId: '55',
      guildId: '66',
      name: 'Openlisten',
    });
    expect(calls[0]?.url.toString()).toBe(
      'https://discord.com/api/oauth2/token',
    );
    expect(calls[0]?.init).toMatchObject({ headers: { Authorization: basic } });
    expect(calls[0]?.body).toEqual({
      grant_type: 'authorization_code',
      code: 'invented-code',
      redirect_uri: exchange.redirectUri,
    });
  });

  it('refuses a returned url that does not match the webhook id and token', async () => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({
        ...discordOk,
        webhook: {
          ...discordOk.webhook,
          url: 'https://discord.com/api/webhooks/9999/other',
        },
      }),
    );
    expect(
      await rejection(exchangeDiscordCode(exchange, options(fetch))),
    ).not.toBeInstanceOf(OAuthRejectedError);
  });

  it('treats unlisted OAuth errors and unrecognised error bodies as unknown outcomes', async () => {
    for (const body of [
      { error: 'temporarily_unavailable' },
      { message: 'x' },
    ]) {
      const { fetch } = recordingFetch(() => jsonResponse(body, 400));
      expect(
        await rejection(exchangeDiscordCode(exchange, options(fetch))),
      ).not.toBeInstanceOf(OAuthRejectedError);
    }
  });

  it('maps invalid_grant and invalid_client', async () => {
    for (const [status, error, reason] of [
      [400, 'invalid_grant', 'grant'],
      [401, 'invalid_client', 'client'],
    ] as const) {
      const { fetch } = recordingFetch(() => jsonResponse({ error }, status));
      expect(
        await rejection(exchangeDiscordCode(exchange, options(fetch))),
      ).toMatchObject({ reason });
    }
  });
});

describe('exchangeLinearCode', () => {
  it('sends the PKCE verifier and client credentials in the form, and reads either scope shape', async () => {
    for (const scope of ['read,issues:create', ['read', 'issues:create']]) {
      const { fetch, calls } = recordingFetch(() =>
        jsonResponse({ ...linearOk, scope }),
      );
      expect(
        await exchangeLinearCode(
          { ...exchange, codeVerifier: 'invented-verifier' },
          options(fetch),
        ),
      ).toEqual({
        accessToken: 'invented-access',
        refreshToken: 'invented-refresh',
        expiresInSeconds: 86399,
        scopes: ['read', 'issues:create'],
      });
      expect(calls[0]?.url.toString()).toBe(
        'https://api.linear.app/oauth/token',
      );
      expect(calls[0]?.body).toEqual({
        grant_type: 'authorization_code',
        code: 'invented-code',
        redirect_uri: exchange.redirectUri,
        client_id: 'invented-client',
        client_secret: 'invented-secret',
        code_verifier: 'invented-verifier',
      });
    }
  });

  it('refuses a grant without issue creation', async () => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({ ...linearOk, scope: 'read' }),
    );
    expect(
      await rejection(
        exchangeLinearCode(
          { ...exchange, codeVerifier: 'invented-verifier' },
          options(fetch),
        ),
      ),
    ).not.toBeInstanceOf(OAuthRejectedError);
  });
});
