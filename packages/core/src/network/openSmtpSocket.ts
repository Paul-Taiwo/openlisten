import { isIP, Socket } from 'node:net';

import type {
  OutboundTarget,
  ResolvedAddress,
  SmtpSocket,
  SmtpSocketOptions,
} from '../types.ts';
import { classifyAddress } from './classifyAddress.ts';
import { decideOutbound } from './decideOutbound.ts';
import { loadPolicySnapshot } from './loadPolicySnapshot.ts';
import { canonicalHost } from './canonicalHost.ts';
import { OutboundRefusedError } from './outboundRefusedError.ts';
import { smtpTlsMode } from './smtpTlsMode.ts';
import { systemResolver } from './systemResolver.ts';

function cancelled(dispatched: boolean): OutboundRefusedError {
  return new OutboundRefusedError(
    'cancelled',
    'the email connection was cancelled',
    dispatched,
  );
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(cancelled(false));
  return new Promise((done, fail) => {
    const abort = () => {
      fail(cancelled(false));
    };
    signal.addEventListener('abort', abort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        done(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        fail(
          error instanceof OutboundRefusedError
            ? new OutboundRefusedError(error.kind, error.reason, false)
            : new OutboundRefusedError(
                'policy',
                'the email connection failed',
                false,
              ),
        );
      },
    );
  });
}

function connect(
  address: string,
  port: number,
  signal: AbortSignal,
): Promise<Socket> {
  if (signal.aborted) return Promise.reject(cancelled(false));
  return new Promise((done, fail) => {
    const socket = new Socket();
    const failed = (error: Error) => {
      signal.removeEventListener('abort', abort);
      socket.destroy();
      fail(error);
    };
    const abort = () => {
      failed(cancelled(true));
    };
    signal.addEventListener('abort', abort, { once: true });
    socket.once('error', failed);
    socket.once('connect', () => {
      signal.removeEventListener('abort', abort);
      socket.removeListener('error', failed);
      done(socket);
    });
    socket.connect(port, address);
  });
}

export async function openSmtpSocket(
  options: SmtpSocketOptions,
): Promise<SmtpSocket> {
  const { signal } = options;
  const { exceptions } = await untilAborted(
    loadPolicySnapshot(options.scope, options.loadPolicy),
    signal,
  );
  const host = canonicalHost(options.host);
  if (host === null)
    throw new OutboundRefusedError(
      'address',
      'the email host is not a valid host name',
      false,
    );
  const version = isIP(host);
  const answers: ResolvedAddress[] =
    version === 0
      ? await untilAborted(
          (options.resolve ?? systemResolver)(host).catch(() => {
            throw new OutboundRefusedError(
              'unresolved',
              `${host} could not be resolved`,
              false,
            );
          }),
          signal,
        )
      : [{ address: host, family: version }];
  if (answers.some(({ address }) => classifyAddress(address) === 'refused'))
    throw new OutboundRefusedError('address', `${host} is not allowed`, false);
  const target = (address: string): OutboundTarget => ({
    scheme: 'smtp',
    host,
    port: options.port,
    address,
  });
  const pinned = answers.find(
    ({ address }) =>
      decideOutbound(options.scope, exceptions, target(address)).allowed,
  );
  if (pinned === undefined)
    throw new OutboundRefusedError('address', `${host} is not allowed`, false);
  const tls = smtpTlsMode(
    options.scope,
    options.port,
    exceptions,
    target(pinned.address),
  );
  if (tls === null)
    throw new OutboundRefusedError(
      'address',
      `port ${String(options.port)} needs an exception that names its TLS mode`,
      false,
    );
  return {
    socket: await connect(pinned.address, options.port, signal),
    tls,
  };
}
