import dns, {
  lookup as namedLookup,
  promises as namedPromises,
  resolve4 as namedResolve4,
} from 'node:dns';
import dnsPromises, {
  lookup as namedPromisesLookup,
  resolve6 as namedPromisesResolve6,
} from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls, { connect as namedTlsConnect } from 'node:tls';

import { fetch as undiciFetch } from 'undici';

const PUBLIC_V4 = '203.0.113.10';
const PUBLIC_V6 = '2001:db8::1';
const IPV4_FAMILY = 4;
const MAPPED_PUBLIC = `::ffff:${PUBLIC_V4}`;
const MAPPED_LOOPBACK = '::ffff:127.0.0.1';
const DOCUMENTED_NAME = 'example.com';
const INVENTED_NAME = 'probe.invented';
const HTTPS_PORT = 443;
const HTTP_PORT = 80;
const LOCAL_PORT = 1;
const LOOKUP_DELAY_MS = 10;
const PROBE_TIMEOUT_MS = 2_000;

const reached: string[] = [];
const stubbed = new Error('stub reached');

net.Socket.prototype.connect = function stubConnect(
  this: net.Socket,
  ...args: unknown[]
): net.Socket {
  reached.push(`socket:${JSON.stringify(args[0])}`);
  this.destroy(stubbed);
  return this;
};
const realTlsConnect = tls.connect;
Reflect.set(tls, 'connect', (...args: unknown[]): unknown => {
  reached.push('tls');
  const socket: unknown = Reflect.apply(realTlsConnect, tls, args);
  return socket;
});
Reflect.set(dns, 'lookup', (hostname: string, ...rest: unknown[]) => {
  reached.push(`lookup:${hostname}`);
  const callback = rest.at(-1);
  if (typeof callback === 'function')
    process.nextTick(() => {
      Reflect.apply(callback, undefined, [stubbed]);
    });
});
Reflect.set(dns.promises, 'lookup', (hostname: string) => {
  reached.push(`promises.lookup:${hostname}`);
  return Promise.reject(stubbed);
});
Reflect.set(dns, 'resolve4', (hostname: string) => {
  reached.push(`resolve4:${hostname}`);
});
Reflect.set(dns.Resolver.prototype, 'resolve4', (hostname: string) => {
  reached.push(`Resolver.resolve4:${hostname}`);
});
Reflect.set(dns.promises, 'resolve6', (hostname: string) => {
  reached.push(`promises.resolve6:${hostname}`);
  return Promise.reject(stubbed);
});

syncBuiltinESMExports();
const namedStubbed =
  namedLookup === dns.lookup &&
  namedResolve4 === dns.resolve4 &&
  namedPromisesLookup === dns.promises.lookup &&
  namedPromisesResolve6 === dns.promises.resolve6 &&
  namedTlsConnect === tls.connect;

const { installEgressGuard } = await import('./installEgressGuard.ts');
installEgressGuard(process.env);

function outcome(error: unknown): string {
  const cause: unknown =
    error instanceof Error && error.cause !== undefined ? error.cause : error;
  if (cause === stubbed) return 'stub';
  if (cause instanceof Error) {
    const code: unknown = Reflect.get(cause, 'code');
    return `${String(code)}:${cause.message}`;
  }
  return String(cause);
}

function settle(start: () => Promise<unknown>): Promise<string> {
  return Promise.race([
    start().then(
      () => 'resolved',
      (error: unknown) => outcome(error),
    ),
    new Promise<string>((done) => {
      setTimeout(() => {
        done('timeout');
      }, PROBE_TIMEOUT_MS);
    }),
  ]);
}

function socketEnd(socket: net.Socket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.once('connect', resolve);
  });
}

function callbackLookup(hostname: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      dns.lookup(hostname, (error) => {
        if (error === null) resolve(hostname);
        else reject(error);
      });
    }, LOOKUP_DELAY_MS);
  });
}

const delayedLookups: string[] = [];
const probes: Record<string, () => Promise<unknown>> = {
  publicIp: () => socketEnd(net.connect({ host: PUBLIC_V4, port: HTTPS_PORT })),
  publicIpPortHost: () => socketEnd(net.connect(HTTPS_PORT, PUBLIC_V4)),
  dnsName: () =>
    socketEnd(net.connect({ host: DOCUMENTED_NAME, port: HTTPS_PORT })),
  tlsPublicIp: () =>
    socketEnd(
      tls.connect({
        host: PUBLIC_V4,
        port: HTTPS_PORT,
        servername: DOCUMENTED_NAME,
      }),
    ),
  tlsDnsName: () => socketEnd(tls.connect(HTTPS_PORT, DOCUMENTED_NAME)),
  undiciFetch: () => undiciFetch(`https://${DOCUMENTED_NAME}/`),
  nodeFetch: () => globalThis.fetch(`https://${DOCUMENTED_NAME}/`),
  undiciFetchIpv6: () => undiciFetch(`http://[${PUBLIC_V6}]/`),
  delayedCustomLookup: () =>
    socketEnd(
      net.connect({
        host: INVENTED_NAME,
        port: HTTP_PORT,
        lookup: (hostname, options, callback) => {
          delayedLookups.push(hostname);
          setTimeout(() => {
            callback(null, PUBLIC_V4, IPV4_FAMILY);
          }, LOOKUP_DELAY_MS);
        },
      }),
    ),
  delayedDnsLookup: () => callbackLookup(DOCUMENTED_NAME),
  promisesLookup: () => dnsPromises.lookup(DOCUMENTED_NAME),
  promisesResolve6: () => dnsPromises.resolve6(DOCUMENTED_NAME),
  namedLookup: () =>
    new Promise((resolve, reject) => {
      namedLookup(DOCUMENTED_NAME, (error) => {
        if (error === null) resolve(DOCUMENTED_NAME);
        else reject(error);
      });
    }),
  namedResolve4: () =>
    new Promise((resolve, reject) => {
      namedResolve4(DOCUMENTED_NAME, (error, addresses) => {
        if (error === null) resolve(addresses);
        else reject(error);
      });
    }),
  namedPromisesLookup: () => namedPromisesLookup(DOCUMENTED_NAME),
  namedPromisesResolve6: () => namedPromisesResolve6(DOCUMENTED_NAME),
  namedNamespaceLookup: () => namedPromises.lookup(DOCUMENTED_NAME),
  namedTlsDnsName: () =>
    socketEnd(namedTlsConnect(HTTPS_PORT, DOCUMENTED_NAME)),
  namedTlsLoopback: () =>
    socketEnd(namedTlsConnect({ host: '127.0.0.1', port: LOCAL_PORT })),
  resolve4: () =>
    new Promise((resolve, reject) => {
      dns.resolve4(DOCUMENTED_NAME, (error, addresses) => {
        if (error === null) resolve(addresses);
        else reject(error);
      });
    }),
  resolverResolve4: () =>
    new Promise((resolve, reject) => {
      new dns.Resolver().resolve4(DOCUMENTED_NAME, (error, addresses) => {
        if (error === null) resolve(addresses);
        else reject(error);
      });
    }),
  ipv6: () => socketEnd(net.connect({ host: PUBLIC_V6, port: HTTP_PORT })),
  ipv6Bracketed: () =>
    socketEnd(net.connect({ host: `[${PUBLIC_V6}]`, port: HTTP_PORT })),
  mappedPublic: () =>
    socketEnd(net.connect({ host: MAPPED_PUBLIC, port: HTTP_PORT })),
  infraWrongPort: () => {
    const infra = new URL(process.env.DATABASE_URL ?? '');
    return socketEnd(
      net.connect({ host: infra.hostname, port: Number(infra.port) + 1 }),
    );
  },
  loopbackV4: () =>
    socketEnd(net.connect({ host: '127.0.0.1', port: LOCAL_PORT })),
  loopbackMapped: () =>
    socketEnd(net.connect({ host: MAPPED_LOOPBACK, port: LOCAL_PORT })),
  loopbackTls: () =>
    socketEnd(tls.connect({ host: '127.0.0.1', port: LOCAL_PORT })),
  loopbackName: () =>
    socketEnd(net.connect({ host: 'localhost', port: LOCAL_PORT })),
  infraExact: () => {
    const infra = new URL(process.env.DATABASE_URL ?? '');
    return socketEnd(
      net.connect({ host: infra.hostname, port: Number(infra.port) }),
    );
  },
};

const outcomes: Record<string, string> = {};
for (const [name, start] of Object.entries(probes)) {
  const before = reached.length;
  outcomes[name] = await settle(start);
  outcomes[`${name}.reached`] = reached.slice(before).join(',');
}

process.stdout.write(
  JSON.stringify({
    outcomes,
    delayedLookups,
    promisesShared: dnsPromises === dns.promises,
    namedStubbed,
  }),
);
