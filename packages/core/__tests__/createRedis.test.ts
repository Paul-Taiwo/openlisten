import { afterEach, describe, expect, it } from 'vitest';

import { createRedis } from '../src/queues/createRedis.ts';

const clients: ReturnType<typeof createRedis>[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.disconnect();
});

function options(url: string) {
  const client = createRedis(url);
  client.on('error', () => undefined);
  clients.push(client);
  return client.options;
}

describe('createRedis', () => {
  it('sends the host name for SNI on a TLS URL', () => {
    expect(options('rediss://cache.example.test:6380').tls).toEqual({
      servername: 'cache.example.test',
    });
  });

  it.each(['rediss://127.0.0.1:6380', 'rediss://[::1]:6380'])(
    'sends no SNI name for the IP address in %s',
    (url) => {
      expect(options(url).tls).toEqual({});
    },
  );

  it.each([
    'rediss://cache.example.test:6380?tls=',
    'rediss://cache.example.test:6380?tls=true',
  ])('keeps its own TLS and SNI settings over the URL query in %s', (url) => {
    expect(options(url).tls).toEqual({ servername: 'cache.example.test' });
  });

  it('uses no TLS on a plain URL', () => {
    expect(options('redis://cache.example.test:6379').tls).toBeUndefined();
  });
});
