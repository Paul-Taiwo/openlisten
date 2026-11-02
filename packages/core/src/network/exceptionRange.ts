import { BlockList, isIP } from 'node:net';

import {
  IANA_IPV4_SPECIAL_PURPOSE_REGISTRY,
  IANA_IPV6_SPECIAL_PURPOSE_REGISTRY,
  CIDR_PARTS,
  IPV4_PREFIX_BITS,
  IPV4_VERSION,
  IPV6_PREFIX_BITS,
} from '../constants.ts';

export function exceptionRange(cidr: string, address: string): boolean {
  const parts = cidr.split('/');
  const [network = '', bits = ''] = parts;
  const version = isIP(network);
  const prefix = Number(bits);
  const family = version === IPV4_VERSION ? 'ipv4' : 'ipv6';
  const maxPrefix =
    version === IPV4_VERSION ? IPV4_PREFIX_BITS : IPV6_PREFIX_BITS;
  if (
    parts.length !== CIDR_PARTS ||
    version === 0 ||
    isIP(address) !== version ||
    !/^\d+$/.test(bits) ||
    prefix > maxPrefix
  )
    return false;
  const registry =
    version === IPV4_VERSION
      ? IANA_IPV4_SPECIAL_PURPOSE_REGISTRY
      : IANA_IPV6_SPECIAL_PURPOSE_REGISTRY;
  const inside = registry.some(([start, size, kind]) => {
    if (kind !== 'exception' || size > prefix) return false;
    const range = new BlockList();
    range.addSubnet(start, size, family);
    return range.check(network, family);
  });
  const own = new BlockList();
  own.addSubnet(network, prefix, family);
  return inside && own.check(address, family);
}
