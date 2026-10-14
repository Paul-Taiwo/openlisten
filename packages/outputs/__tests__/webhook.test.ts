import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { sendDigest, signWebhook, verifyWebhook } from '../src/index.ts';
import { digest, recordingFetch } from './helpers.ts';

const secret = 'a'.repeat(32);
const timestamp = '1791936000';
const body = '{"hello":"世界"}';

describe('webhook signatures', () => {
  it('matches HMAC-SHA256 over the exact timestamp and bytes', () => {
    const signature = signWebhook(secret, timestamp, body);
    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');
    expect(signature).toBe(`v1=${expected}`);
    expect(verifyWebhook(secret, timestamp, body, signature)).toBe(true);
  });
  it.each([
    '',
    'v1=abc',
    'v2=' + 'a'.repeat(64),
    'v1=' + 'z'.repeat(64),
    'v1=' + 'a'.repeat(66),
  ])('rejects malformed signature %s safely', (signature) => {
    expect(verifyWebhook(secret, timestamp, body, signature)).toBe(false);
  });
  it('rejects changes to key, timestamp, body and signature', () => {
    const signature = signWebhook(secret, timestamp, body);
    expect(verifyWebhook('b'.repeat(32), timestamp, body, signature)).toBe(
      false,
    );
    expect(verifyWebhook(secret, '1791936001', body, signature)).toBe(false);
    expect(verifyWebhook(secret, timestamp, body + ' ', signature)).toBe(false);
    expect(verifyWebhook(secret, timestamp, body, 'v1=' + '0'.repeat(64))).toBe(
      false,
    );
  });
  it('signs the same body and timestamp that are sent over HTTP', async () => {
    const now = new Date('2026-10-14T00:00:00.123Z');
    const input = digest(2);
    const { fetch, calls } = recordingFetch(
      () => new Response(null, { status: 204 }),
    );
    await sendDigest(
      { kind: 'webhook', url: 'http://localhost:4000', secret },
      input,
      { fetch, timeoutMs: 1000, now: () => now },
    );
    expect(calls).toHaveLength(1);
    const [call] = calls;
    if (call === undefined) throw new Error('request missing');
    const headers = new Headers(call.init.headers);
    const sentTimestamp = z
      .string()
      .parse(headers.get('X-Openlisten-Timestamp'));
    const signature = z.string().parse(headers.get('X-Openlisten-Signature'));
    expect(sentTimestamp).toBe(String(Math.floor(now.getTime() / 1000)));
    expect(
      verifyWebhook(
        secret,
        sentTimestamp,
        z.string().parse(call.init.body),
        signature,
      ),
    ).toBe(true);
    expect(call.body).toMatchObject({
      type: 'mentions',
      project: input.project,
      sentAt: now.toISOString(),
    });
    expect(call.body.mentions).toHaveLength(2);
    expect(JSON.stringify(call.body)).not.toContain(secret);
  });
});
