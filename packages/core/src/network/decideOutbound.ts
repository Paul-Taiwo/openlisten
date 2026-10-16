import { BlockList, isIPv4 } from 'node:net';

import { DEFAULT_OUTBOUND_PORTS } from '../constants.ts';
import type {
  OutboundDecision,
  OutboundException,
  OutboundScope,
  OutboundTarget,
} from '../types.ts';
import { classifyAddress } from './classifyAddress.ts';
import { sameScope } from './sameScope.ts';

function coversAddress(exception: OutboundException, address: string): boolean {
  const family = isIPv4(address) ? 'ipv4' : 'ipv6';
  if (exception.cidr === undefined) return exception.address === address;
  const [network = '', prefix = ''] = exception.cidr.split('/');
  const list = new BlockList();
  list.addSubnet(network, Number(prefix), isIPv4(network) ? 'ipv4' : 'ipv6');
  return list.check(address, family);
}

export function decideOutbound(
  scope: OutboundScope,
  exceptions: readonly OutboundException[],
  target: OutboundTarget,
): OutboundDecision {
  const kind = classifyAddress(target.address);
  if (kind === 'refused')
    return {
      allowed: false,
      reason: `address ${target.address} is never allowed`,
    };
  const host = target.host.toLowerCase();
  const matched = exceptions.some(
    (exception) =>
      sameScope(exception.scope, scope) &&
      exception.scheme === target.scheme &&
      exception.host === host &&
      exception.port === target.port &&
      coversAddress(exception, target.address),
  );
  if (matched) return { allowed: true, exception: true };
  if (kind === 'exception')
    return {
      allowed: false,
      reason: `${target.address} is a private address and needs an operator exception`,
    };
  const ports: readonly number[] = DEFAULT_OUTBOUND_PORTS[target.scheme];
  return ports.includes(target.port)
    ? { allowed: true, exception: false }
    : {
        allowed: false,
        reason: `port ${String(target.port)} needs an operator exception`,
      };
}
