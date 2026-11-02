import dns, { type LookupAddress, type LookupOptions } from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import tls from 'node:tls';

const LOOPBACK_NAME = 'localhost';
const LOOPBACK_V4 = '127.0.0.1';
const LOOPBACK_V6 = '::1';
const LOOPBACK_V4_PREFIX = 8;
const IPV4_FAMILY = 4;
const IPV6_FAMILY = 6;
const INSTALLED = Symbol.for('openlisten.egressGuard');
const DEFAULT_PORTS: Record<string, string> = {
  'postgres:': '5432',
  'postgresql:': '5432',
  'redis:': '6379',
  'rediss:': '6379',
};

interface Target {
  host: string;
  port: string;
}

type Callback = (...args: unknown[]) => void;

const loopback = new net.BlockList();
loopback.addSubnet(LOOPBACK_V4, LOOPBACK_V4_PREFIX, 'ipv4');
loopback.addAddress(LOOPBACK_V6, 'ipv6');

function bare(host: string): string {
  return host.replace(/^\[|\]$/g, '').toLowerCase();
}

function infraTargets(env: NodeJS.ProcessEnv): Target[] {
  return [env.DATABASE_URL, env.REDIS_URL].flatMap((value) => {
    if (value === undefined || !URL.canParse(value)) return [];
    const url = new URL(value);
    return [
      {
        host: bare(url.hostname),
        port: url.port === '' ? (DEFAULT_PORTS[url.protocol] ?? '') : url.port,
      },
    ];
  });
}

function isLoopbackAddress(host: string): boolean {
  const family = net.isIP(host);
  if (family === 0) return false;
  return loopback.check(host, family === IPV4_FAMILY ? 'ipv4' : 'ipv6');
}

function refusal(detail: string): Error {
  return Object.assign(new Error(`test egress refused: ${detail}`), {
    code: 'EGRESS_REFUSED',
  });
}

function connectRefusal(target: Target): Error {
  return refusal(`${target.host}:${target.port} is not loopback`);
}

function lookupRefusal(hostname: unknown): Error {
  return refusal(`no lookup of ${String(hostname)}`);
}

function loopbackLookup(
  hostname: string,
  options: LookupOptions,
  callback: Callback,
): void {
  const all: LookupAddress[] = [
    { address: LOOPBACK_V4, family: IPV4_FAMILY },
    { address: LOOPBACK_V6, family: IPV6_FAMILY },
  ];
  const wanted = all.filter(
    (entry) =>
      options.family === undefined ||
      options.family === 0 ||
      options.family === entry.family ||
      options.family === `IPv${String(entry.family)}`,
  );
  process.nextTick(() => {
    if (options.all === true) callback(null, wanted);
    else callback(null, wanted[0]?.address, wanted[0]?.family);
  });
}

function connectTarget(args: unknown[]): Target | null {
  const [first, second] = args;
  const options: unknown = Array.isArray(first) ? first[0] : first;
  if (typeof options === 'object' && options !== null) {
    const fields = new Map<string, unknown>(Object.entries(options));
    if (typeof fields.get('path') === 'string') return null;
    if (fields.get('socket') !== undefined) return null;
    const host = fields.get('host');
    return {
      host: bare(typeof host === 'string' ? host : LOOPBACK_NAME),
      port: String(fields.get('port')),
    };
  }
  if (typeof options === 'string' && Number.isNaN(Number(options))) return null;
  return {
    host: bare(typeof second === 'string' ? second : LOOPBACK_NAME),
    port: String(options),
  };
}

function original(holder: object, name: string) {
  const value: unknown = Reflect.get(holder, name);
  if (typeof value !== 'function') throw new Error(`${name} is not wrapped`);
  return value;
}

export function installEgressGuard(env: NodeJS.ProcessEnv): void {
  if (Reflect.get(globalThis, INSTALLED) === true) return;
  Reflect.set(globalThis, INSTALLED, true);
  const infra = infraTargets(env);
  const infraHost = (host: string) =>
    infra.some((target) => target.host === bare(host));
  const allowed = (target: Target) =>
    isLoopbackAddress(target.host) ||
    target.host === LOOPBACK_NAME ||
    infra.some(
      (entry) => entry.host === target.host && entry.port === target.port,
    );
  const resolvable = (hostname: string) =>
    isLoopbackAddress(bare(hostname)) ||
    bare(hostname) === LOOPBACK_NAME ||
    infraHost(hostname);

  const socketConnect = original(net.Socket.prototype, 'connect');
  net.Socket.prototype.connect = function guardedConnect(
    this: net.Socket,
    ...args: unknown[]
  ): net.Socket {
    const target = connectTarget(args);
    if (target !== null && !allowed(target)) {
      this.destroy(connectRefusal(target));
      return this;
    }
    if (target?.host === LOOPBACK_NAME) {
      const [first] = args;
      const options: unknown = Array.isArray(first) ? first[0] : first;
      if (typeof options === 'object' && options !== null)
        Reflect.set(options, 'lookup', loopbackLookup);
    }
    Reflect.apply(socketConnect, this, args);
    return this;
  };

  const tlsConnect = original(tls, 'connect');
  Reflect.set(tls, 'connect', (...args: unknown[]): unknown => {
    const target = connectTarget(args);
    if (target !== null && !allowed(target)) {
      const socket = new tls.TLSSocket(new net.Socket());
      socket.destroy(connectRefusal(target));
      return socket;
    }
    const connected: unknown = Reflect.apply(tlsConnect, tls, args);
    return connected;
  });

  const lookup = original(dns, 'lookup');
  Reflect.set(dns, 'lookup', (hostname: string, ...rest: unknown[]) => {
    if (resolvable(hostname)) {
      Reflect.apply(lookup, dns, [hostname, ...rest]);
      return;
    }
    const callback = rest.at(-1);
    const error = lookupRefusal(hostname);
    if (typeof callback === 'function')
      process.nextTick(() => {
        Reflect.apply(callback, undefined, [error]);
      });
  });

  const promiseLookup = original(dns.promises, 'lookup');
  Reflect.set(
    dns.promises,
    'lookup',
    (hostname: string, ...rest: unknown[]): unknown => {
      if (!resolvable(hostname)) return Promise.reject(lookupRefusal(hostname));
      const answer: unknown = Reflect.apply(promiseLookup, dns.promises, [
        hostname,
        ...rest,
      ]);
      return answer;
    },
  );

  const resolverMethods = (holder: object) =>
    Object.getOwnPropertyNames(holder).filter(
      (name) =>
        name.startsWith('resolve') ||
        name === 'reverse' ||
        name === 'lookupService',
    );
  for (const holder of [
    dns,
    dns.promises,
    dns.Resolver.prototype,
    dns.promises.Resolver.prototype,
  ])
    for (const name of resolverMethods(holder))
      Reflect.set(holder, name, (hostname: unknown, ...rest: unknown[]) => {
        const error = lookupRefusal(hostname);
        const callback = rest.at(-1);
        if (holder === dns || holder === dns.Resolver.prototype) {
          if (typeof callback === 'function')
            process.nextTick(() => {
              Reflect.apply(callback, undefined, [error]);
            });
          return undefined;
        }
        return Promise.reject(error);
      });
  syncBuiltinESMExports();
}
