import {
  canonicalHost,
  openSmtpSocket,
  OutboundRefusedError,
} from '@openlisten/core';
import { createTransport } from 'nodemailer';

import type {
  EmailTransport,
  OpenedSmtp,
  SmtpConfig,
  SmtpNetwork,
} from '../types.ts';
import { emailFailure } from './emailFailure.ts';

export function createEmailTransport(
  smtp: SmtpConfig,
  timeoutMs: number,
  network: SmtpNetwork,
): EmailTransport {
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(timeoutMs),
  ]);
  const opened: OpenedSmtp = { closed: false };
  try {
    const host = canonicalHost(smtp.host);
    if (host === null)
      throw new OutboundRefusedError(
        'address',
        'the email host is not a valid host name',
        false,
      );
    const transport = createTransport({
      host,
      port: smtp.port,
      secure: false,
      requireTLS: true,
      ignoreTLS: false,
      opportunisticTLS: false,
      tls: {
        rejectUnauthorized: true,
        servername: host,
        ...(network.ca === undefined ? {} : { ca: network.ca }),
      },
      auth:
        smtp.user === undefined
          ? undefined
          : { user: smtp.user, pass: smtp.password },
      connectionTimeout: timeoutMs,
      greetingTimeout: timeoutMs,
      socketTimeout: timeoutMs,
      dnsTimeout: timeoutMs,
      disableFileAccess: true,
      disableUrlAccess: true,
      getSocket: (...[, callback]) => {
        if (opened.closed || signal.aborted) {
          callback(new Error('Email transport is closed'), false);
          return;
        }
        openSmtpSocket({
          scope: network.scope,
          loadPolicy: network.loadPolicy,
          host,
          port: smtp.port,
          signal,
          resolve: network.resolve,
        }).then(
          ({ socket, tls }) => {
            if (opened.closed || signal.aborted) {
              socket.destroy();
              callback(new Error('Email transport is closed'), false);
              return;
            }
            opened.socket = socket;
            callback(null, {
              connection: socket,
              secure: tls === 'implicit',
              requireTLS: tls === 'starttls',
            });
          },
          (error: unknown) => {
            callback(emailFailure(error), false);
          },
        );
      },
    });
    return {
      sendMail: (message) => transport.sendMail(message),
      close: () => {
        opened.closed = true;
        controller.abort();
        opened.socket?.destroy();
        transport.close();
      },
    };
  } catch (error) {
    throw emailFailure(error);
  }
}
