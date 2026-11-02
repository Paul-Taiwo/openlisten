import { BlockList, isIPv4, isIPv6 } from 'node:net';

import {
  CLOUD_METADATA_ADDRESSES,
  IANA_IPV4_SPECIAL_PURPOSE_REGISTRY,
  IANA_IPV6_SPECIAL_PURPOSE_REGISTRY,
  IPV4_BYTES,
  IPV4_EMBEDDED_IN_IPV6,
  IPV4_EMBEDDED_OFFSET,
  IPV6_6TO4,
  IPV6_6TO4_OFFSET,
  IPV6_GLOBAL_UNICAST,
} from '../constants.ts';
import type { AddressClass } from '../types.ts';
import { ipv6Bytes } from './ipv6Bytes.ts';

function ranges(
  family: 'ipv4' | 'ipv6',
  table: readonly (readonly [string, number, AddressClass])[],
  wanted: AddressClass,
): BlockList {
  const list = new BlockList();
  for (const [network, prefix, kind] of table)
    if (kind === wanted) list.addSubnet(network, prefix, family);
  return list;
}

function single(
  family: 'ipv6',
  table: readonly (readonly [string, number])[],
): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of table)
    list.addSubnet(network, prefix, family);
  return list;
}

const IPV4_REFUSED = ranges(
  'ipv4',
  IANA_IPV4_SPECIAL_PURPOSE_REGISTRY,
  'refused',
);
const IPV4_EXCEPTION = ranges(
  'ipv4',
  IANA_IPV4_SPECIAL_PURPOSE_REGISTRY,
  'exception',
);
const IPV6_REFUSED = ranges(
  'ipv6',
  IANA_IPV6_SPECIAL_PURPOSE_REGISTRY,
  'refused',
);
const IPV6_EXCEPTION = ranges(
  'ipv6',
  IANA_IPV6_SPECIAL_PURPOSE_REGISTRY,
  'exception',
);
const IPV6_EMBEDDED = single('ipv6', IPV4_EMBEDDED_IN_IPV6);
const IPV6_SIX_TO_FOUR = single('ipv6', [IPV6_6TO4]);
const IPV6_UNICAST = single('ipv6', [IPV6_GLOBAL_UNICAST]);
const METADATA = new BlockList();
for (const address of CLOUD_METADATA_ADDRESSES)
  METADATA.addAddress(address, isIPv4(address) ? 'ipv4' : 'ipv6');

function classifyIpv4(address: string): AddressClass {
  if (METADATA.check(address, 'ipv4')) return 'refused';
  if (IPV4_REFUSED.check(address, 'ipv4')) return 'refused';
  if (IPV4_EXCEPTION.check(address, 'ipv4')) return 'exception';
  return 'public';
}

function embedded(bytes: number[], offset: number): string {
  return bytes.slice(offset, offset + IPV4_BYTES).join('.');
}

export function classifyAddress(address: string): AddressClass {
  if (isIPv4(address)) return classifyIpv4(address);
  const bytes = isIPv6(address) ? ipv6Bytes(address) : null;
  if (bytes === null) return 'refused';
  if (METADATA.check(address, 'ipv6')) return 'refused';
  if (IPV6_EMBEDDED.check(address, 'ipv6'))
    return classifyIpv4(embedded(bytes, IPV4_EMBEDDED_OFFSET));
  if (IPV6_SIX_TO_FOUR.check(address, 'ipv6'))
    return classifyIpv4(embedded(bytes, IPV6_6TO4_OFFSET));
  if (IPV6_EXCEPTION.check(address, 'ipv6')) return 'exception';
  if (IPV6_REFUSED.check(address, 'ipv6')) return 'refused';
  return IPV6_UNICAST.check(address, 'ipv6') ? 'public' : 'refused';
}
