import { describe, expect, it } from 'vitest';

import { classifyAddress } from '../src/network/classifyAddress.ts';
import { decideOutbound } from '../src/network/decideOutbound.ts';
import { smtpTlsMode } from '../src/network/smtpTlsMode.ts';
import { policySnapshotSchema } from '../src/schemas.ts';
import type { OutboundException, OutboundScope } from '../src/types.ts';

const A: OutboundScope = { kind: 'workspace', workspaceId: 'workspace-a' };
const B: OutboundScope = { kind: 'workspace', workspaceId: 'workspace-b' };
const ADMIN_SCOPE: OutboundScope = { kind: 'admin' };
const OLLAMA: OutboundException = {
  scope: A,
  scheme: 'http',
  host: 'ollama.internal',
  port: 11434,
  address: '10.0.0.12',
};

describe('classifyAddress', () => {
  it.each([
    ['8.8.8.8', 'public'],
    ['2606:4700::1', 'public'],
    ['::ffff:8.8.8.8', 'public'],
    ['64:ff9b::808:808', 'public'],
    ['2002:808:808::1', 'public'],
    ['127.0.0.1', 'exception'],
    ['10.1.2.3', 'exception'],
    ['172.20.0.1', 'exception'],
    ['192.168.1.1', 'exception'],
    ['100.64.0.1', 'exception'],
    ['::1', 'exception'],
    ['fd00::1', 'exception'],
    ['169.254.169.254', 'refused'],
    ['169.254.170.2', 'refused'],
    ['100.100.100.200', 'refused'],
    ['168.63.129.16', 'refused'],
    ['fd00:ec2::254', 'refused'],
    ['0.0.0.0', 'refused'],
    ['224.0.0.1', 'refused'],
    ['255.255.255.255', 'refused'],
    ['240.0.0.1', 'refused'],
    ['192.0.2.1', 'refused'],
    ['198.18.0.1', 'refused'],
    ['::', 'refused'],
    ['fe80::1', 'refused'],
    ['ff02::1', 'refused'],
    ['2001:db8::1', 'refused'],
    ['2001::1', 'refused'],
    ['64:ff9b:1::1', 'refused'],
    ['4000::1', 'refused'],
    ['::7f00:1', 'refused'],
    ['not an address', 'refused'],
  ])('classifies %s as %s', (address, kind) => {
    expect(classifyAddress(address)).toBe(kind);
  });

  it.each([
    ['::ffff:169.254.169.254'],
    ['::ffff:a9fe:a9fe'],
    ['64:ff9b::a9fe:a9fe'],
    ['2002:a9fe:a9fe::1'],
  ])('refuses metadata hidden in %s', (address) => {
    expect(classifyAddress(address)).toBe('refused');
  });

  it.each([['::ffff:127.0.0.1'], ['64:ff9b::7f00:1'], ['2002:7f00:1::1']])(
    'treats loopback hidden in %s as needing an exception',
    (address) => {
      expect(classifyAddress(address)).toBe('exception');
    },
  );
});

describe('decideOutbound', () => {
  const target = {
    scheme: 'http' as const,
    host: 'ollama.internal',
    port: 11434,
    address: '10.0.0.12',
  };

  it('allows a private address only through a matching exception', () => {
    expect(decideOutbound(A, [OLLAMA], target)).toEqual({
      allowed: true,
      exception: true,
    });
    expect(decideOutbound(A, [], target).allowed).toBe(false);
    expect(
      decideOutbound(A, [OLLAMA], { ...target, port: 11435 }).allowed,
    ).toBe(false);
    expect(
      decideOutbound(A, [OLLAMA], { ...target, address: '10.0.0.13' }).allowed,
    ).toBe(false);
    expect(
      decideOutbound(A, [OLLAMA], { ...target, scheme: 'https' }).allowed,
    ).toBe(false);
    expect(
      decideOutbound(A, [OLLAMA], { ...target, host: 'other.internal' })
        .allowed,
    ).toBe(false);
  });

  it('never lets an exception admit another workspace or the admin scope', () => {
    expect(decideOutbound(B, [OLLAMA], target).allowed).toBe(false);
    expect(decideOutbound(ADMIN_SCOPE, [OLLAMA], target).allowed).toBe(false);
    expect(
      decideOutbound(A, [{ ...OLLAMA, scope: ADMIN_SCOPE }], target).allowed,
    ).toBe(false);
  });

  it('never admits a refused address, even with an exception for it', () => {
    const metadata = { ...target, address: '169.254.169.254' };
    expect(
      decideOutbound(A, [{ ...OLLAMA, address: '169.254.169.254' }], metadata)
        .allowed,
    ).toBe(false);
  });

  it('admits a private range only for the exception CIDR', () => {
    const ranged = { ...OLLAMA, cidr: '10.0.0.0/24' };
    expect(
      decideOutbound(A, [ranged], { ...target, address: '10.0.0.77' }).allowed,
    ).toBe(true);
    expect(
      decideOutbound(A, [ranged], { ...target, address: '10.0.1.1' }).allowed,
    ).toBe(false);
  });

  it('keeps public destinations to the default ports unless excepted', () => {
    const publicTarget = {
      scheme: 'https' as const,
      host: 'api.example.com',
      port: 443,
      address: '8.8.8.8',
    };
    expect(decideOutbound(A, [], publicTarget)).toEqual({
      allowed: true,
      exception: false,
    });
    expect(decideOutbound(A, [], { ...publicTarget, port: 8443 }).allowed).toBe(
      false,
    );
    expect(
      decideOutbound(
        A,
        [
          {
            scope: A,
            scheme: 'https',
            host: 'api.example.com',
            port: 8443,
            address: '8.8.8.8',
          },
        ],
        { ...publicTarget, port: 8443 },
      ).allowed,
    ).toBe(true);
    expect(
      decideOutbound(A, [], {
        ...publicTarget,
        scheme: 'smtp',
        port: 587,
      }).allowed,
    ).toBe(true);
    expect(
      decideOutbound(A, [], { ...publicTarget, scheme: 'smtp', port: 2525 })
        .allowed,
    ).toBe(false);
  });
});

describe('exception ranges in a policy snapshot', () => {
  const scope: OutboundScope = {
    kind: 'workspace',
    workspaceId: '00000000-0000-4000-8000-000000000001',
  };
  function snapshot(cidr: string, address = '10.0.0.5') {
    return policySnapshotSchema.safeParse({
      generation: 1,
      exceptions: [
        {
          scope,
          scheme: 'http',
          host: 'relay.test',
          port: 8080,
          address,
          cidr,
        },
      ],
    }).success;
  }

  it('accepts a range inside one private registry range that contains the address', () => {
    expect(snapshot('10.0.0.0/24')).toBe(true);
    expect(snapshot('fd00::/64', 'fd00::5')).toBe(true);
  });

  it('refuses malformed, public, too broad or non-containing ranges', () => {
    expect(snapshot('not-a-range')).toBe(false);
    expect(snapshot('10.0.0.0/33')).toBe(false);
    expect(snapshot('10.0.0.0/x')).toBe(false);
    expect(snapshot('10.0.0.0/8/garbage')).toBe(false);
    expect(snapshot('0.0.0.0/0')).toBe(false);
    expect(snapshot('8.8.8.0/24', '8.8.8.8')).toBe(false);
    expect(snapshot('10.0.0.0/7')).toBe(false);
    expect(snapshot('10.0.1.0/24')).toBe(false);
    expect(snapshot('169.254.0.0/16', '169.254.169.254')).toBe(false);
  });
});

describe('smtpTlsMode', () => {
  const scope: OutboundScope = {
    kind: 'workspace',
    workspaceId: '00000000-0000-4000-8000-000000000002',
  };
  const relay = (port: number) => ({
    scheme: 'smtp' as const,
    host: 'relay.test',
    port,
    address: '10.0.0.9',
  });

  it('maps the standard ports without an exception', () => {
    expect(smtpTlsMode(scope, 465, [], relay(465))).toBe('implicit');
    expect(smtpTlsMode(scope, 587, [], relay(587))).toBe('starttls');
    expect(smtpTlsMode(scope, 25, [], relay(25))).toBe('starttls');
  });

  it('takes another port only from a matching exception that names its mode', () => {
    const named: OutboundException = {
      scope,
      ...relay(2525),
      smtpTls: 'starttls',
    };
    expect(smtpTlsMode(scope, 2525, [named], relay(2525))).toBe('starttls');
    expect(smtpTlsMode(scope, 2525, [], relay(2525))).toBeNull();
    expect(
      smtpTlsMode(
        {
          kind: 'workspace',
          workspaceId: '00000000-0000-4000-8000-000000000003',
        },
        2525,
        [named],
        relay(2525),
      ),
    ).toBeNull();
  });
});
