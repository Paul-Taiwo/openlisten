import net from 'node:net';
import tls from 'node:tls';

import { refusalOutcome, type OutboundPurpose } from '@openlisten/core';
import { deniedPolicyFetch } from '@openlisten/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlueskyAdapter } from '../src/bluesky/createBlueskyAdapter.ts';
import { createHackerNewsAdapter } from '../src/hn/createHackerNewsAdapter.ts';
import { blueskyConfigSchema, hnConfigSchema } from '../src/schemas.ts';

const clock = () => new Date('2026-10-13T12:00:00Z');
const common = {
  cursor: null,
  keywords: ['Example'],
  negativeKeywords: [],
  packs: [],
  signal: new AbortController().signal,
};
const OFFICIAL_BLUESKY = 'https://bsky.social';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fixed-host adapters through a denying policy', () => {
  it.each<{
    name: string;
    host: string;
    purpose: OutboundPurpose;
    poll: (fetch: typeof globalThis.fetch) => Promise<unknown>;
  }>([
    {
      name: 'Hacker News',
      host: 'hn.algolia.com',
      purpose: 'public-read',
      poll: (fetch) =>
        createHackerNewsAdapter(fetch, clock).fetchSince({
          ...common,
          config: hnConfigSchema.parse({
            hitsPerPage: 100,
            timeoutMs: 10_000,
            initialLookbackHours: 24,
            overlapMinutes: 0,
          }),
        }),
    },
    {
      name: 'Bluesky',
      host: new URL(OFFICIAL_BLUESKY).hostname,
      purpose: 'credentialed',
      poll: (fetch) =>
        createBlueskyAdapter(fetch, clock).fetchSince({
          ...common,
          config: blueskyConfigSchema.parse({
            handle: 'viewer.example.test',
            appPassword: 'invented-password',
            serviceUrl: OFFICIAL_BLUESKY,
            pageSize: 100,
            timeoutMs: 10_000,
            initialLookbackHours: 24,
            overlapMinutes: 15,
          }),
        }),
    },
  ])(
    '$name resolves its official host, is refused and opens no socket',
    async ({ host, purpose, poll }) => {
      const sockets = vi.spyOn(net.Socket.prototype, 'connect');
      const tlsSockets = vi.spyOn(tls, 'connect');
      const { fetch, resolved } = deniedPolicyFetch(purpose);
      const error: unknown = await poll(fetch).catch(
        (reason: unknown) => reason,
      );
      expect(refusalOutcome(error)).toBe('refused-address');
      expect(resolved.length).toBeGreaterThan(0);
      expect(new Set(resolved)).toEqual(new Set([host]));
      expect(sockets).not.toHaveBeenCalled();
      expect(tlsSockets).not.toHaveBeenCalled();
    },
  );
});
