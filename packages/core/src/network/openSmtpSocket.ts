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
import { OutboundRefusedError } from './outboundRefusedError.ts';
import { smtpTlsMode } from './smtpTlsMode.ts';
import { systemResolver } from './systemResolver.ts';

function cancelled(): OutboundRefusedError {
  return new OutboundRefusedError('the email connection was cancelled');
}

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise((done, fail) => {
    const abort = () => {
      fail(cancelled());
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
            ? error
            : new OutboundRefusedError('the email connection failed'),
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
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise((done, fail) => {
    const socket = new Socket();
    const failed = (error: Error) => {
      signal.removeEventListener('abort', abort);
      socket.destroy();
      fail(error);
    };
    const abort = () => {
      failed(cancelled());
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
  const host = options.host.toLowerCase();
  const version = isIP(host);
  const answers: ResolvedAddress[] =
    version === 0
      ? await untilAborted(
          (options.resolve ?? systemResolver)(host).catch(() => {
            throw new OutboundRefusedError(`${host} could not be resolved`);
          }),
          signal,
        )
      : [{ address: host, family: version }];
  if (answers.some(({ address }) => classifyAddress(address) === 'refused'))
    throw new OutboundRefusedError(`${host} is not allowed`);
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
    throw new OutboundRefusedError(`${host} is not allowed`);
  const tls = smtpTlsMode(
    options.scope,
    options.port,
    exceptions,
    target(pinned.address),
  );
  if (tls === null)
    throw new OutboundRefusedError(
      `port ${String(options.port)} needs an exception that names its TLS mode`,
    );
  return {
    socket: await connect(pinned.address, options.port, signal),
    tls,
  };
}
