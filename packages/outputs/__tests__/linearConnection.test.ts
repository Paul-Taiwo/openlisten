import { describe, expect, it } from 'vitest';

import { OutboundRefusedError } from '@openlisten/core';

import {
  listLinearTeams,
  refreshLinearGrant,
  OAuthRejectedError,
  ProviderUnavailableError,
  refreshLinearToken,
} from '../src/index.ts';
import { LINEAR_RESPONSE_MAX_BYTES } from '../src/constants.ts';
import { clock, jsonResponse, recordingFetch } from './helpers.ts';

const options = (fetch: typeof globalThis.fetch) => ({
  fetch,
  now: clock,
  timeoutMs: 1000,
});
const refresh = {
  clientId: 'invented-client',
  clientSecret: 'invented-secret',
  refreshToken: 'invented-old-refresh',
};
const rotated = {
  access_token: 'invented-new-access',
  refresh_token: 'invented-new-refresh',
  token_type: 'Bearer',
  expires_in: 3600,
  scope: 'read,issues:create',
};
const organization = { id: 'org-1', name: 'Northwind' };

function teamsPage(
  nodes: { id: string; name: string }[],
  endCursor: string | null,
) {
  return {
    data: {
      organization,
      teams: {
        nodes,
        pageInfo: { hasNextPage: endCursor !== null, endCursor },
      },
    },
  };
}

async function rejection(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  if (!(error instanceof Error)) throw new Error('expected a rejection');
  return error;
}

describe('refreshLinearToken', () => {
  it('sends the refresh grant with client credentials and returns the rotated pair', async () => {
    const { fetch, calls } = recordingFetch(() => jsonResponse(rotated));
    expect(await refreshLinearToken(refresh, options(fetch))).toEqual({
      accessToken: 'invented-new-access',
      refreshToken: 'invented-new-refresh',
      expiresInSeconds: 3600,
      scopes: ['read', 'issues:create'],
    });
    expect(calls[0]?.url.toString()).toBe('https://api.linear.app/oauth/token');
    expect(calls[0]?.body).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'invented-old-refresh',
      client_id: 'invented-client',
      client_secret: 'invented-secret',
    });
    expect(calls[0]?.init).toMatchObject({ redirect: 'error' });
  });

  it('maps documented rejections to grant and client reasons', async () => {
    for (const [error, reason] of [
      ['invalid_grant', 'grant'],
      ['invalid_client', 'client'],
      ['unauthorized_client', 'client'],
    ] as const) {
      const { fetch } = recordingFetch(() => jsonResponse({ error }, 400));
      const caught = await rejection(
        refreshLinearToken(refresh, options(fetch)),
      );
      expect(caught).toBeInstanceOf(OAuthRejectedError);
      expect(caught).toMatchObject({ reason });
    }
  });

  it('reports rate limits and server errors with their status, never as a rejection', async () => {
    for (const status of [429, 500, 503]) {
      const { fetch } = recordingFetch(() => jsonResponse({}, status));
      const caught = await rejection(
        refreshLinearToken(refresh, options(fetch)),
      );
      expect(caught).toBeInstanceOf(ProviderUnavailableError);
      expect(caught).toMatchObject({ status });
    }
  });

  it('treats a success without a rotated refresh token or with fewer scopes as unknown', async () => {
    for (const body of [
      { ...rotated, refresh_token: undefined },
      { ...rotated, scope: 'read' },
      { ...rotated, token_type: 'mac' },
      { ...rotated, access_token: 'invented\r\naccess' },
      { ...rotated, access_token: 'invented\taccess' },
      { ...rotated, refresh_token: 'invented refresh' },
      { ...rotated, refresh_token: 'invented-réfresh' },
    ]) {
      const { fetch } = recordingFetch(() => jsonResponse(body));
      const caught = await rejection(
        refreshLinearToken(refresh, options(fetch)),
      );
      expect(caught).not.toBeInstanceOf(OAuthRejectedError);
      expect(caught).not.toBeInstanceOf(ProviderUnavailableError);
    }
  });
});

describe('listLinearTeams', () => {
  it('reads one page with the given authorization and returns the next cursor', async () => {
    const { fetch, calls } = recordingFetch((call, index) =>
      jsonResponse(
        index === 0
          ? teamsPage([{ id: 'team-1', name: 'Payments' }], 'cursor-1')
          : teamsPage([{ id: 'team-2', name: 'Growth' }], null),
      ),
    );
    const first = await listLinearTeams(
      'Bearer invented-access',
      null,
      options(fetch),
    );
    expect(first).toEqual({
      organization,
      teams: [{ id: 'team-1', name: 'Payments' }],
      next: 'cursor-1',
    });
    const second = await listLinearTeams(
      'Bearer invented-access',
      first.next,
      options(fetch),
    );
    expect(second.next).toBeNull();
    expect(calls.map((call) => call.body.variables)).toEqual([
      { after: null },
      { after: 'cursor-1' },
    ]);
    expect(calls[0]?.init).toMatchObject({
      headers: { Authorization: 'Bearer invented-access' },
      redirect: 'error',
    });
    expect(String(calls[0]?.body.query)).toContain('teams(first: 50');
  });

  it('fails the whole page on a partial GraphQL error', async () => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({
        ...teamsPage([{ id: 'team-1', name: 'Payments' }], null),
        errors: [{ message: 'team hidden' }],
      }),
    );
    await expect(
      listLinearTeams('Bearer invented-access', null, options(fetch)),
    ).rejects.toThrow();
  });

  it('refuses a page larger than requested', async () => {
    const nodes = Array.from({ length: 51 }, (value, index) => ({
      id: `team-${String(index)}`,
      name: `Team ${String(index)}`,
    }));
    const { fetch } = recordingFetch(() =>
      jsonResponse(teamsPage(nodes, null)),
    );
    await expect(
      listLinearTeams('Bearer invented-access', null, options(fetch)),
    ).rejects.toThrow();
  });

  it('refuses a page that says there is more without a usable cursor', async () => {
    for (const endCursor of [null, '']) {
      const { fetch } = recordingFetch(() =>
        jsonResponse({
          data: {
            organization,
            teams: {
              nodes: [{ id: 'team-1', name: 'Payments' }],
              pageInfo: { hasNextPage: true, endCursor },
            },
          },
        }),
      );
      await expect(
        listLinearTeams('Bearer invented-access', null, options(fetch)),
      ).rejects.toThrow();
    }
  });

  it('refuses an oversized response whether declared or streamed', async () => {
    const big = 'x'.repeat(LINEAR_RESPONSE_MAX_BYTES + 1);
    const declared = recordingFetch(
      () =>
        new Response('{}', {
          headers: { 'Content-Length': String(big.length) },
        }),
    );
    const streamed = recordingFetch(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(big));
              controller.close();
            },
          }),
        ),
    );
    for (const { fetch } of [declared, streamed])
      await expect(
        listLinearTeams('Bearer invented-access', null, options(fetch)),
      ).rejects.toThrow('Linear returned an unreadable response');
  });
});

describe('refreshLinearGrant', () => {
  it('maps every refresh result to a typed outcome', async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => jsonResponse(rotated), 'granted'],
      [() => jsonResponse({ error: 'invalid_grant' }, 400), 'grant-rejected'],
      [() => jsonResponse({ error: 'invalid_client' }, 401), 'client-rejected'],
      [() => jsonResponse({}, 429), 'retry'],
      [() => jsonResponse({}, 503), 'uncertain'],
      [() => jsonResponse({ ...rotated, refresh_token: '' }), 'uncertain'],
      [
        () =>
          Promise.reject(
            new OutboundRefusedError('address', 'private address', false),
          ),
        'retry',
      ],
      [() => Promise.reject(new Error('socket hang up')), 'uncertain'],
    ];
    for (const [respond, kind] of cases) {
      const { fetch } = recordingFetch(respond);
      expect(await refreshLinearGrant(refresh, options(fetch))).toMatchObject({
        kind,
      });
    }
  });
});
