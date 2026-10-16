import { readFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { TLSSocket } from 'node:tls';

import type {
  OutboundException,
  OutboundResolver,
  OutboundScope,
  PolicySnapshot,
} from '@openlisten/core';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createEmailTransport } from '../src/email/createEmailTransport.ts';
import type {
  BriefEmailMessage,
  SmtpConfig,
  SmtpNetwork,
} from '../src/types.ts';

const FIXTURES = new URL('../../core/__tests__/fixtures/', import.meta.url);
const TRUSTED = {
  cert: readFileSync(new URL('network-test-cert.pem', FIXTURES), 'utf8'),
  key: readFileSync(new URL('network-test-key.pem', FIXTURES), 'utf8'),
};
const UNTRUSTED = {
  cert: readFileSync(new URL('untrusted-test-cert.pem', FIXTURES), 'utf8'),
  key: readFileSync(new URL('untrusted-test-key.pem', FIXTURES), 'utf8'),
};
const IDNA = {
  cert: readFileSync(new URL('idna-test-cert.pem', FIXTURES), 'utf8'),
  key: readFileSync(new URL('idna-test-key.pem', FIXTURES), 'utf8'),
};
const A_LABEL = 'xn--bcher-kva.invented';
const TLS_MODES: ('implicit' | 'starttls')[] = ['implicit', 'starttls'];
const LOOPBACK = '127.0.0.1';
const SMTP_FAILURE = 'Email delivery failed';
const TIMEOUT_MS = 2000;
const SHORT_TIMEOUT_MS = 100;
const SETTLE_MS = 100;
const HOST = 'pinned.test';
const listening = z.object({ port: z.number() });
const scope: OutboundScope = {
  kind: 'workspace',
  workspaceId: '00000000-0000-4000-8000-0000000000aa',
};
const message: BriefEmailMessage = {
  from: 'brief@invented.test',
  to: ['team@invented.test'],
  subject: 'Invented brief',
  text: 'Invented body',
  html: '<p>Invented body</p>',
  disableFileAccess: true,
  disableUrlAccess: true,
};

interface Fixture {
  port: number;
  connections: number;
  closed: number;
  commands: string[];
  close: () => Promise<void>;
}

const open: Fixture[] = [];

function answer(socket: Socket, text: string) {
  socket.write(`${text}\r\n`);
}

function speak(
  socket: Socket,
  fixture: Fixture,
  pem: { cert: string; key: string },
  starttls: boolean,
  secured: boolean,
  refuse: boolean,
) {
  const reading = { data: false, buffer: '' };
  socket.on('data', (chunk: Buffer) => {
    reading.buffer += chunk.toString('utf8');
    const lines = reading.buffer.split('\r\n');
    reading.buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (reading.data) {
        if (line === '.') {
          reading.data = false;
          answer(socket, '250 queued');
        }
        continue;
      }
      const verb = line.split(' ')[0]?.toUpperCase() ?? '';
      fixture.commands.push(verb);
      if (verb === 'EHLO') {
        answer(socket, '250-fixture');
        if (starttls && !secured) answer(socket, '250-STARTTLS');
        answer(socket, '250 AUTH PLAIN LOGIN');
      } else if (verb === 'STARTTLS') {
        if (!starttls) {
          answer(socket, '502 not offered');
          continue;
        }
        if (refuse) {
          answer(socket, '454 TLS not available');
          continue;
        }
        answer(socket, '220 ready');
        socket.removeAllListeners('data');
        const upgraded = new TLSSocket(socket, { isServer: true, ...pem });
        speak(upgraded, fixture, pem, starttls, true, refuse);
        return;
      } else if (verb === 'AUTH') answer(socket, '235 accepted');
      else if (verb === 'DATA') {
        reading.data = true;
        answer(socket, '354 go ahead');
      } else if (verb === 'QUIT') {
        answer(socket, '221 bye');
        socket.end();
      } else answer(socket, '250 ok');
    }
  });
  socket.on('error', () => undefined);
}

async function fixture(
  mode: 'implicit' | 'starttls',
  pem: { cert: string; key: string },
  starttls = true,
  refuse = false,
): Promise<Fixture> {
  const state: Fixture = {
    port: 0,
    connections: 0,
    closed: 0,
    commands: [],
    close: () => Promise.resolve(),
  };
  const sockets = new Set<Socket>();
  const server: Server = createServer((plain) => {
    state.connections += 1;
    sockets.add(plain);
    plain.on('close', () => {
      state.closed += 1;
    });
    const socket =
      mode === 'implicit'
        ? new TLSSocket(plain, { isServer: true, ...pem })
        : plain;
    speak(socket, state, pem, starttls, mode === 'implicit', refuse);
    answer(socket, '220 fixture ESMTP');
  });
  await new Promise<void>((done) => server.listen(0, LOOPBACK, done));
  state.port = listening.parse(server.address()).port;
  state.close = () =>
    new Promise((done) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => {
        done();
      });
    });
  open.push(state);
  return state;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((server) => server.close()));
});

function exception(
  port: number,
  smtpTls?: 'implicit' | 'starttls',
): OutboundException {
  return {
    scope,
    scheme: 'smtp',
    host: HOST,
    port,
    address: LOOPBACK,
    ...(smtpTls === undefined ? {} : { smtpTls }),
  };
}

function network(
  loadPolicy: () => Promise<unknown>,
  resolve: OutboundResolver = () =>
    Promise.resolve([{ address: LOOPBACK, family: 4 }]),
): SmtpNetwork {
  return { scope, loadPolicy, resolve, ca: TRUSTED.cert };
}

function policy(
  exceptions: OutboundException[],
  generation = 1,
): () => Promise<PolicySnapshot> {
  return () => Promise.resolve({ generation, exceptions });
}

function smtp(port: number, host = HOST): SmtpConfig {
  return {
    host,
    port,
    user: 'invented-user',
    password: 'invented-password',
    from: message.from,
    to: message.to,
  };
}

async function send(config: SmtpConfig, net: SmtpNetwork) {
  const transport = createEmailTransport(config, TIMEOUT_MS, net);
  try {
    return await transport.sendMail(message);
  } finally {
    transport.close();
  }
}

describe('the guarded SMTP transport', () => {
  it('sends over implicit TLS on the pinned socket', async () => {
    const server = await fixture('implicit', TRUSTED);
    await send(
      smtp(server.port),
      network(policy([exception(server.port, 'implicit')])),
    );
    expect(server.connections).toBe(1);
    expect(server.commands).toEqual(
      expect.arrayContaining(['EHLO', 'AUTH', 'DATA']),
    );
  });

  it('upgrades the same pinned socket with STARTTLS before AUTH', async () => {
    const server = await fixture('starttls', TRUSTED);
    await send(
      smtp(server.port),
      network(policy([exception(server.port, 'starttls')])),
    );
    expect(server.connections).toBe(1);
    expect(server.commands).toContain('STARTTLS');
    expect(server.commands).toContain('AUTH');
    expect(server.commands.indexOf('STARTTLS')).toBeLessThan(
      server.commands.indexOf('AUTH'),
    );
    expect(server.commands).toContain('DATA');
  });

  it('refuses before AUTH or content when the server does not offer STARTTLS', async () => {
    const server = await fixture('starttls', TRUSTED, false);
    await expect(
      send(
        smtp(server.port),
        network(policy([exception(server.port, 'starttls')])),
      ),
    ).rejects.toThrow();
    expect(server.commands).not.toContain('AUTH');
    expect(server.commands).not.toContain('DATA');
  });

  it('refuses before AUTH or content when the server advertises STARTTLS but refuses it', async () => {
    const server = await fixture('starttls', TRUSTED, true, true);
    await expect(
      send(
        smtp(server.port),
        network(policy([exception(server.port, 'starttls')])),
      ),
    ).rejects.toThrow();
    expect(server.commands).toContain('STARTTLS');
    expect(server.commands).not.toContain('AUTH');
    expect(server.commands).not.toContain('DATA');
  });

  it.each([
    ['implicit', 'a certificate for another host', TRUSTED, 'other.test'],
    ['implicit', 'a certificate from an untrusted issuer', UNTRUSTED, HOST],
    ['starttls', 'a certificate for another host', TRUSTED, 'other.test'],
    ['starttls', 'a certificate from an untrusted issuer', UNTRUSTED, HOST],
  ] as const)(
    'over %s refuses %s before AUTH or content',
    async (mode, label, pem, host) => {
      const server = await fixture(mode, pem);
      await expect(
        send(smtp(server.port, host), {
          ...network(policy([{ ...exception(server.port, mode), host }])),
        }),
        label,
      ).rejects.toThrow();
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('DATA');
    },
  );

  it.each(TLS_MODES)(
    'sends over %s to a Unicode host, checked against its A-label certificate',
    async (mode) => {
      const server = await fixture(mode, IDNA);
      const resolved: string[] = [];
      await send(smtp(server.port, 'BÜCHER.Invented'), {
        ...network(
          policy([{ ...exception(server.port, mode), host: A_LABEL }]),
          (host) => {
            resolved.push(host);
            return Promise.resolve([{ address: LOOPBACK, family: 4 }]);
          },
        ),
        ca: IDNA.cert,
      });
      expect(resolved).toEqual([A_LABEL]);
      expect(server.connections).toBe(1);
      expect(server.commands).toContain('DATA');
    },
  );

  it('refuses a configured host that is not a host name before connecting', async () => {
    const server = await fixture('implicit', TRUSTED);
    expect(() =>
      createEmailTransport(
        smtp(server.port, 'relay.invented/admin'),
        TIMEOUT_MS,
        network(policy([exception(server.port, 'implicit')])),
      ),
    ).toThrow(SMTP_FAILURE);
    expect(server.connections).toBe(0);
  });

  it('connects nowhere for a metadata literal, a host resolving to a refused address, or a failed policy load', async () => {
    const server = await fixture('implicit', TRUSTED);
    const allowed = policy([exception(server.port, 'implicit')]);
    await expect(
      send(smtp(server.port, '169.254.169.254'), network(allowed)),
    ).rejects.toThrow(SMTP_FAILURE);
    await expect(
      send(
        smtp(server.port),
        network(allowed, () =>
          Promise.resolve([
            { address: LOOPBACK, family: 4 },
            { address: '169.254.169.254', family: 4 },
          ]),
        ),
      ),
    ).rejects.toThrow(SMTP_FAILURE);
    await expect(
      send(
        smtp(server.port),
        network(() => Promise.reject(new Error('database unavailable'))),
      ),
    ).rejects.toThrow(SMTP_FAILURE);
    expect(server.connections).toBe(0);
  });

  it('resolves the host once and connects to the pinned answer', async () => {
    const server = await fixture('implicit', TRUSTED);
    const lookups = { count: 0 };
    await send(
      smtp(server.port),
      network(policy([exception(server.port, 'implicit')]), () => {
        lookups.count += 1;
        return Promise.resolve(
          lookups.count === 1
            ? [{ address: LOOPBACK, family: 4 }]
            : [{ address: '169.254.169.254', family: 4 }],
        );
      }),
    );
    expect(lookups.count).toBe(1);
    expect(server.connections).toBe(1);
  });

  it('needs an exception that names the TLS mode for a non-default port', async () => {
    const server = await fixture('implicit', TRUSTED);
    await expect(
      send(smtp(server.port), network(policy([exception(server.port)]))),
    ).rejects.toThrow(SMTP_FAILURE);
    await expect(send(smtp(server.port), network(policy([])))).rejects.toThrow(
      SMTP_FAILURE,
    );
    expect(server.connections).toBe(0);
    await send(
      smtp(server.port),
      network(policy([exception(server.port, 'implicit')])),
    );
    expect(server.connections).toBe(1);
  });

  it('refuses the next send once the exception is revoked in a newer policy', async () => {
    const server = await fixture('implicit', TRUSTED);
    const current = {
      snapshot: {
        generation: 1,
        exceptions: [exception(server.port, 'implicit')],
      },
    };
    const live = network(() => Promise.resolve(current.snapshot));
    await send(smtp(server.port), live);
    expect(server.connections).toBe(1);
    current.snapshot = { generation: 2, exceptions: [] };
    await expect(send(smtp(server.port), live)).rejects.toThrow(SMTP_FAILURE);
    expect(server.connections).toBe(1);
  });
});

describe('cancelling a guarded SMTP send', () => {
  function hold(kind: 'policy' | 'resolver', port: number) {
    const gate = {
      release: (): void => undefined,
      began: (): void => undefined,
    };
    const began = new Promise<void>((done) => {
      gate.began = done;
    });
    const open = new Promise<void>((done) => {
      gate.release = done;
    });
    const allowed = policy([exception(port, 'implicit')]);
    const loadPolicy = async () => {
      if (kind === 'policy') {
        gate.began();
        await open;
      }
      return allowed();
    };
    const resolve: OutboundResolver = async () => {
      if (kind === 'resolver') {
        gate.began();
        await open;
      }
      return [{ address: LOOPBACK, family: 4 }];
    };
    return { began, release: gate.release, net: network(loadPolicy, resolve) };
  }

  it.each(['policy', 'resolver'] as const)(
    'starts no delivery when the transport closes while the %s is still pending',
    async (kind) => {
      const server = await fixture('implicit', TRUSTED);
      const { began, release, net } = hold(kind, server.port);
      const transport = createEmailTransport(
        smtp(server.port),
        TIMEOUT_MS,
        net,
      );
      const sending = transport.sendMail(message);
      await began;
      transport.close();
      release();
      await expect(sending).rejects.toThrow();
      await new Promise((done) => setTimeout(done, SETTLE_MS));
      expect(server.connections).toBe(0);
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('DATA');
    },
  );

  it.each(['policy', 'resolver'] as const)(
    'starts no delivery when the overall deadline passes while the %s is still pending',
    async (kind) => {
      const server = await fixture('implicit', TRUSTED);
      const { began, release, net } = hold(kind, server.port);
      const transport = createEmailTransport(
        smtp(server.port),
        SHORT_TIMEOUT_MS,
        net,
      );
      const sending = transport.sendMail(message);
      await began;
      await expect(sending).rejects.toThrow();
      release();
      await new Promise((done) => setTimeout(done, SETTLE_MS));
      transport.close();
      expect(server.connections).toBe(0);
      expect(server.commands).not.toContain('DATA');
    },
  );

  it('still sends normally and leaves no socket open after close', async () => {
    const server = await fixture('implicit', TRUSTED);
    const { release, net } = hold('policy', server.port);
    release();
    await send(smtp(server.port), net);
    expect(server.commands).toContain('DATA');
    await new Promise((done) => setTimeout(done, SETTLE_MS));
    expect(server.closed).toBe(server.connections);
  });
});
