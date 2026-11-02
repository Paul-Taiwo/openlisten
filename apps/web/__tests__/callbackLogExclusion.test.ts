import { describe, expect, it } from 'vitest';

import nextConfig from '../next.config.ts';

describe('callback request logging', () => {
  it('skips every provider callback path and nothing else', () => {
    const { logging } = nextConfig;
    const ignore =
      logging !== false && typeof logging?.incomingRequests === 'object'
        ? (logging.incomingRequests.ignore ?? [])
        : [];
    const skipped = (path: string) => ignore.some((rule) => rule.test(path));
    for (const provider of ['slack', 'discord', 'linear'])
      expect(
        skipped(
          `/api/destinations/oauth/${provider}/callback?state=invented&code=invented`,
        ),
      ).toBe(true);
    for (const path of ['/settings?section=routes', '/login', '/api/health'])
      expect(skipped(path)).toBe(false);
  });
});
