import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

const PROBE = fileURLToPath(
  new URL('./egress/egressProbe.ts', import.meta.url),
);
const INVENTED_PASSWORD = 'invented-probe-password';
const INVENTED_DATABASE_URL = `postgres://probe:${INVENTED_PASSWORD}@db.invented:5432/probe`;
const PROBE_TIMEOUT_MS = 30_000;
const REFUSED = /^EGRESS_REFUSED:/;
const PUBLIC_PORT = 443;

const probeSchema = z.object({
  outcomes: z.record(z.string(), z.string()),
  delayedLookups: z.array(z.string()),
  promisesShared: z.boolean(),
  namedStubbed: z.boolean(),
});

function runProbe() {
  return probeSchema.parse(
    JSON.parse(
      execFileSync(process.execPath, [PROBE], {
        env: { DATABASE_URL: INVENTED_DATABASE_URL },
        encoding: 'utf8',
        timeout: PROBE_TIMEOUT_MS,
      }),
    ),
  );
}

describe('test egress guard', () => {
  const probe = runProbe();

  it.each([
    'publicIp',
    'publicIpPortHost',
    'dnsName',
    'tlsPublicIp',
    'tlsDnsName',
    'undiciFetch',
    'nodeFetch',
    'undiciFetchIpv6',
    'delayedCustomLookup',
    'delayedDnsLookup',
    'promisesLookup',
    'promisesResolve6',
    'resolve4',
    'resolverResolve4',
    'ipv6',
    'ipv6Bracketed',
    'mappedPublic',
    'infraWrongPort',
    'namedLookup',
    'namedResolve4',
    'namedPromisesLookup',
    'namedPromisesResolve6',
    'namedNamespaceLookup',
    'namedTlsDnsName',
  ])('refuses %s before any real socket or lookup', (name) => {
    expect(probe.outcomes[name]).toMatch(REFUSED);
    expect(probe.outcomes[`${name}.reached`]).toBe('');
  });

  it.each([
    ['loopbackV4', 'socket:'],
    ['loopbackMapped', 'socket:'],
    ['loopbackTls', 'tls,socket:'],
    ['namedTlsLoopback', 'tls,socket:'],
    ['loopbackName', 'socket:'],
    ['infraExact', 'socket:'],
  ])('passes %s through to the real transport', (name, prefix) => {
    expect(probe.outcomes[name]).toBe('stub');
    expect(probe.outcomes[`${name}.reached`]).toMatch(new RegExp(`^${prefix}`));
  });

  it('never runs a custom lookup or names a credential', () => {
    expect(probe.delayedLookups).toEqual([]);
    expect(probe.promisesShared).toBe(true);
    expect(probe.namedStubbed).toBe(true);
    expect(JSON.stringify(probe.outcomes)).not.toContain(INVENTED_PASSWORD);
  });

  it('is installed in this test process', async () => {
    const socket = connect({ host: '203.0.113.10', port: PUBLIC_PORT });
    const error = await new Promise((resolve) => socket.once('error', resolve));
    expect(error).toMatchObject({ code: 'EGRESS_REFUSED' });
  });
});
