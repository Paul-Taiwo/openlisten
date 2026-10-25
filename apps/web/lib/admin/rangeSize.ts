import { IPV4_BITS, IPV6_BITS } from '../constants.ts';

export function rangeSize(cidr: string): string {
  const [network = '', prefix = ''] = cidr.split('/');
  const bits = network.includes(':') ? IPV6_BITS : IPV4_BITS;
  return (2n ** BigInt(bits - Number(prefix))).toLocaleString('en-GB');
}
