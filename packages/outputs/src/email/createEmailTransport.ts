import { Socket } from 'node:net';

import { createTransport } from 'nodemailer';

import type { EmailTransport, SmtpConfig } from '../types.ts';
import { emailFailure } from './emailFailure.ts';

export function createEmailTransport(
  smtp: SmtpConfig,
  timeoutMs: number,
): EmailTransport {
  let socket: Socket | undefined;
  let closed = false;
  try {
    const transport = createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      requireTLS: smtp.user !== undefined && !smtp.secure,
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
      getSocket: (options, callback) => {
        if (closed) {
          callback(new Error('Email transport is closed'), false);
          return;
        }
        const connection = new Socket();
        socket = connection;
        const failed = (error: Error) => {
          callback(error, false);
        };
        connection.once('error', failed);
        connection.once('connect', () => {
          connection.removeListener('error', failed);
          callback(null, { connection });
        });
        connection.connect(smtp.port, smtp.host);
      },
    });
    return {
      sendMail: (message) => transport.sendMail(message),
      close: () => {
        closed = true;
        socket?.destroy();
        transport.close();
      },
    };
  } catch (error) {
    throw emailFailure(error);
  }
}
