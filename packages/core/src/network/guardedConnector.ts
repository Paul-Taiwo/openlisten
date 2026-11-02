import { isIP } from 'node:net';

import { buildConnector } from 'undici';

import type {
  OutboundException,
  OutboundResolver,
  OutboundScope,
} from '../types.ts';
import { bareHost } from './bareHost.ts';
import { classifyAddress } from './classifyAddress.ts';
import { decideOutbound } from './decideOutbound.ts';
import { OutboundRefusedError } from './outboundRefusedError.ts';
import { outboundTarget } from './outboundTarget.ts';
import { systemResolver } from './systemResolver.ts';

export function guardedConnector(
  scope: OutboundScope,
  exceptions: readonly OutboundException[],
  exceptionMode: boolean,
  resolve: OutboundResolver = systemResolver,
  ca?: string,
): buildConnector.connector {
  const connect = buildConnector(ca === undefined ? {} : { ca });
  const admits = (
    host: string,
    protocol: string,
    port: string,
    address: string,
  ) => {
    const decision = decideOutbound(
      scope,
      exceptions,
      outboundTarget(protocol, host, port, address),
    );
    return decision.allowed && decision.exception === exceptionMode;
  };
  return (options, callback) => {
    const host = bareHost(options.hostname);
    if (isIP(host) !== 0) {
      if (admits(host, options.protocol, options.port, host))
        connect(options, callback);
      else
        callback(
          new OutboundRefusedError('address', `${host} is not allowed`),
          null,
        );
      return;
    }
    resolve(host).then(
      (answers) => {
        const refused = answers.some(
          ({ address }) => classifyAddress(address) === 'refused',
        );
        const [pinned] = answers.filter(({ address }) =>
          admits(host, options.protocol, options.port, address),
        );
        if (refused || pinned === undefined) {
          callback(
            new OutboundRefusedError('address', `${host} is not allowed`),
            null,
          );
          return;
        }
        connect(
          { ...options, hostname: pinned.address, servername: host },
          callback,
        );
      },
      (error: unknown) => {
        callback(
          new OutboundRefusedError(
            'unresolved',
            `${host} could not be resolved: ${String(error)}`,
          ),
          null,
        );
      },
    );
  };
}
