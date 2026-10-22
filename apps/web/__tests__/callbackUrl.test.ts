import { describe, expect, it } from 'vitest';

import { callbackUrl } from '../lib/oauth/callbackUrl.ts';

describe('callbackUrl', () => {
  it('allows plain http only for Linear on localhost with an explicit port', () => {
    expect(callbackUrl('linear', 'http://localhost:3100')).toBe(
      'http://localhost:3100/api/destinations/oauth/linear/callback',
    );
    expect(callbackUrl('linear', 'http://localhost')).toBeNull();
    expect(callbackUrl('linear', 'http://127.0.0.1:3100')).toBeNull();
    expect(callbackUrl('slack', 'http://localhost:3100')).toBeNull();
  });

  it('allows https for every provider on a bare origin', () => {
    expect(callbackUrl('discord', 'https://listen.example.test')).toBe(
      'https://listen.example.test/api/destinations/oauth/discord/callback',
    );
    expect(
      callbackUrl('discord', 'https://listen.example.test/app'),
    ).toBeNull();
  });
});
