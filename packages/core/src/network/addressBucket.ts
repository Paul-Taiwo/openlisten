import { BlockList } from 'node:net';

import {
  AUTH_RATE_IPV6_PREFIX_BITS,
  BYTE_BITS,
  IPV4_BYTES,
  IPV4_EMBEDDED_IN_IPV6,
  IPV4_EMBEDDED_OFFSET,
} from '../constants.ts';
import { ipv6Bytes } from './ipv6Bytes.ts';

const EMBEDDED_IPV4 = new BlockList();
for (const [network, prefix] of IPV4_EMBEDDED_IN_IPV6)
  EMBEDDED_IPV4.addSubnet(network, prefix, 'ipv6');

export function addressBucket(address: string): string {
  const bytes = ipv6Bytes(address);
  if (bytes === null) return address;
  if (EMBEDDED_IPV4.check(address, 'ipv6'))
    return bytes
      .slice(IPV4_EMBEDDED_OFFSET, IPV4_EMBEDDED_OFFSET + IPV4_BYTES)
      .join('.');
  const network = Buffer.from(
    bytes.slice(0, AUTH_RATE_IPV6_PREFIX_BITS / BYTE_BITS),
  ).toString('hex');
  return `${network}/${String(AUTH_RATE_IPV6_PREFIX_BITS)}`;
}
