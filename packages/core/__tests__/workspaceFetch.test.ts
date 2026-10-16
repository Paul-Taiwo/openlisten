import { createServer } from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { OUTBOUND_PURPOSES } from '../src/constants.ts';
import { OutboundRefusedError } from '../src/network/outboundRefusedError.ts';
import { refusalOutcome } from '../src/network/refusalOutcome.ts';
import { workspaceFetch } from '../src/network/workspaceFetch.ts';

const server = createServer();
const hits = { count: 0 };
server.on('connection', (socket) => {
  hits.count += 1;
  socket.destroy();
});
let port = 0;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string')
    throw new Error('no port');
  ({ port } = address);
});

beforeEach(() => {
  hits.count = 0;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('workspaceFetch', () => {
  it.each(OUTBOUND_PURPOSES)(
    'refuses a loopback destination for %s work without connecting',
    async (purpose) => {
      const fetch = workspaceFetch('workspace-a', purpose);
      await expect(
        fetch(`https://localhost:${String(port)}/`),
      ).rejects.toBeInstanceOf(OutboundRefusedError);
      await expect(
        fetch(`http://127.0.0.1:${String(port)}/`),
      ).rejects.toBeInstanceOf(OutboundRefusedError);
      expect(hits.count).toBe(0);
    },
  );

  it('never sends credentialed work over plain http', async () => {
    await expect(
      workspaceFetch('workspace-a', 'credentialed')('http://example.com/'),
    ).rejects.toThrow('credentials are never sent over plain http');
  });
});

describe('refusalOutcome', () => {
  it('finds the refusal kind however deeply an SDK wrapped it', () => {
    const refusal = new OutboundRefusedError('redirect', 'not followed');
    expect(refusalOutcome(refusal)).toBe('refused-redirect');
    expect(
      refusalOutcome(
        new Error('connection', {
          cause: new TypeError('x', { cause: refusal }),
        }),
      ),
    ).toBe('refused-redirect');
    expect(refusalOutcome(new Error('timeout'))).toBeNull();
    expect(refusalOutcome('refused')).toBeNull();
  });
});
