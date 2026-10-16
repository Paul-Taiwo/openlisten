import { isIPv4, isIPv6 } from 'node:net';

import { BYTE_BITS, BYTE_MASK, HEX_RADIX, IPV6_BYTES } from '../constants.ts';

function groupBytes(part: string): number[] {
  if (part === '') return [];
  return part.split(':').flatMap((group) => {
    if (isIPv4(group)) return group.split('.').map(Number);
    const value = parseInt(group, HEX_RADIX);
    return [value >> BYTE_BITS, value & BYTE_MASK];
  });
}

export function ipv6Bytes(address: string): number[] | null {
  if (!isIPv6(address)) return null;
  const compressed = address.includes('::');
  const [head = '', tail = ''] = address.split('::');
  const front = groupBytes(head);
  const back = compressed ? groupBytes(tail) : [];
  const fill = IPV6_BYTES - front.length - back.length;
  if (fill < 0 || (!compressed && fill !== 0)) return null;
  return [...front, ...new Array<number>(fill).fill(0), ...back];
}
