import {
  Agent,
  fetch,
  Request,
  type RequestInfo,
  type RequestInit,
  type Response,
} from 'undici';

import { isIP } from 'node:net';

import {
  OUTBOUND_CONNECTIONS_PER_ORIGIN,
  OUTBOUND_KEEP_ALIVE_MAX_MS,
  OUTBOUND_KEEP_ALIVE_MS,
  OUTBOUND_MAX_DISPATCHERS,
  OUTBOUND_MAX_ORIGINS_PER_AGENT,
  OUTBOUND_MAX_REDIRECTS,
  OUTBOUND_READ_METHODS,
  REDIRECT_STATUSES,
  OUTBOUND_EXCEPTION_CONNECTIONS,
  OUTBOUND_EXCEPTION_KEEP_ALIVE_MS,
} from '../constants.ts';
import { policySnapshotSchema } from '../schemas.ts';
import type {
  OutboundScope,
  PolicyFetchOptions,
  PolicySnapshot,
} from '../types.ts';
import { decideOutbound } from './decideOutbound.ts';
import { guardedConnector } from './guardedConnector.ts';
import { OutboundRefusedError } from './outboundRefusedError.ts';
import { outboundTarget } from './outboundTarget.ts';
import { sameScope } from './sameScope.ts';

const publicAgents = new Map<string, Agent>();

function scopeKey(scope: OutboundScope): string {
  return scope.kind === 'instance'
    ? 'instance'
    : `workspace:${scope.workspaceId}`;
}

function closeAgents(matches: (name: string) => boolean): void {
  for (const [name, agent] of publicAgents)
    if (matches(name)) {
      publicAgents.delete(name);
      void agent.close();
    }
}

function touch<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  map.set(key, value);
}

function oldest<T>(map: Map<string, T>): string | undefined {
  const [first] = map.keys();
  return first;
}

function refusalCause(error: unknown): unknown {
  return error instanceof TypeError &&
    error.cause instanceof OutboundRefusedError
    ? error.cause
    : error;
}

function readMethod(method: string): boolean {
  return OUTBOUND_READ_METHODS.some((read) => read === method);
}

export function createPolicyFetch(
  options: PolicyFetchOptions,
): (input: RequestInfo, init?: RequestInit) => Promise<Response> {
  const { scope } = options;
  const purpose = options.purpose ?? 'credentialed';
  const key = scopeKey(scope);
  const lease: { generation?: number; initial?: Promise<PolicySnapshot> } = {};
  const latched = { refused: false };
  const load = async (): Promise<PolicySnapshot> => {
    const raw = await Promise.resolve()
      .then(() => options.loadPolicy())
      .catch(() => {
        throw new OutboundRefusedError(
          'the network policy could not be loaded',
        );
      });
    const parsed = policySnapshotSchema.safeParse(raw);
    if (
      !parsed.success ||
      !parsed.data.exceptions.every((exception) =>
        sameScope(exception.scope, scope),
      )
    )
      throw new OutboundRefusedError('the network policy is not valid');
    return parsed.data;
  };
  const changed = () => new OutboundRefusedError('the network policy changed');
  const retire = (generation: number) => {
    closeAgents(
      (name) =>
        name.startsWith(`${key}#`) && name !== `${key}#${String(generation)}`,
    );
  };
  const accept = (snapshot: PolicySnapshot): PolicySnapshot => {
    if (latched.refused) throw changed();
    if (lease.generation === undefined) {
      lease.generation = snapshot.generation;
      retire(snapshot.generation);
    }
    if (snapshot.generation !== lease.generation) {
      latched.refused = true;
      retire(snapshot.generation);
      throw changed();
    }
    return snapshot;
  };
  const current = async (): Promise<PolicySnapshot> => {
    if (latched.refused) throw changed();
    if (lease.generation === undefined) {
      lease.initial ??= load();
      return accept(
        await lease.initial.catch((error: unknown) => {
          lease.initial = undefined;
          throw error;
        }),
      );
    }
    return accept(await load());
  };
  const isException = (url: URL, snapshot: PolicySnapshot) =>
    snapshot.exceptions.some((exception) => {
      const target = outboundTarget(
        url.protocol,
        url.hostname,
        url.port,
        exception.address,
      );
      return (
        exception.host === target.host &&
        exception.port === target.port &&
        exception.scheme === target.scheme &&
        decideOutbound(scope, [exception], target).allowed
      );
    });
  const publicAgent = (generation: number) => {
    const publicName = `${key}#${String(generation)}`;
    const existing = publicAgents.get(publicName);
    if (existing !== undefined) {
      touch(publicAgents, publicName, existing);
      return existing;
    }
    while (publicAgents.size >= OUTBOUND_MAX_DISPATCHERS) {
      const evicted = oldest(publicAgents);
      if (evicted === undefined) break;
      closeAgents((name) => name === evicted);
    }
    const agent = new Agent({
      maxOrigins: OUTBOUND_MAX_ORIGINS_PER_AGENT,
      connections: OUTBOUND_CONNECTIONS_PER_ORIGIN,
      keepAliveTimeout: OUTBOUND_KEEP_ALIVE_MS,
      keepAliveMaxTimeout: OUTBOUND_KEEP_ALIVE_MAX_MS,
      connect: guardedConnector(scope, [], false, options.resolve, options.ca),
    });
    publicAgents.set(publicName, agent);
    return agent;
  };
  const send = async (request: Request, signal: AbortSignal) => {
    const snapshot = await current();
    const { exceptions } = snapshot;
    const url = new URL(request.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new OutboundRefusedError(`${url.protocol} is not allowed`);
    const exception = isException(url, snapshot);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0) {
      const decision = decideOutbound(
        scope,
        exceptions,
        outboundTarget(url.protocol, host, url.port, host),
      );
      if (!decision.allowed) throw new OutboundRefusedError(decision.reason);
    }
    if (url.protocol === 'http:' && !exception && purpose === 'credentialed')
      throw new OutboundRefusedError(
        'credentials are never sent over plain http',
      );
    const dispatcher = exception
      ? new Agent({
          pipelining: OUTBOUND_EXCEPTION_KEEP_ALIVE_MS,
          connections: OUTBOUND_EXCEPTION_CONNECTIONS,
          connect: guardedConnector(
            scope,
            exceptions,
            true,
            options.resolve,
            options.ca,
          ),
        })
      : publicAgent(snapshot.generation);
    try {
      const response = await fetch(request, {
        dispatcher,
        redirect: 'manual',
        signal,
      });
      return { response, exception, snapshot };
    } catch (error: unknown) {
      throw refusalCause(error);
    } finally {
      if (exception) void dispatcher.close();
    }
  };
  return async (input, init) => {
    const first = new Request(input, init);
    const signal =
      options.timeoutMs === undefined
        ? first.signal
        : AbortSignal.any([
            first.signal,
            AbortSignal.timeout(options.timeoutMs),
          ]);
    const mode = first.redirect;
    let request = first;
    for (let hop = 0; ; hop += 1) {
      const { response, exception, snapshot } = await send(request, signal);
      const location = response.headers.get('location');
      const redirected =
        REDIRECT_STATUSES.some((status) => status === response.status) &&
        location !== null;
      if (!redirected || mode === 'manual') return response;
      await response.body?.cancel();
      const next = new URL(location, request.url);
      const from = new URL(request.url);
      const refusal =
        mode === 'error' || purpose !== 'public-read'
          ? 'redirects are not followed for this request'
          : !readMethod(request.method)
            ? 'only reads follow redirects'
            : request.body !== null
              ? 'requests with a body are not redirected'
              : hop >= OUTBOUND_MAX_REDIRECTS
                ? 'too many redirects'
                : from.protocol === 'https:' && next.protocol === 'http:'
                  ? 'redirect would downgrade to plain http'
                  : exception || isException(next, snapshot)
                    ? 'redirects never involve an operator exception'
                    : null;
      if (refusal !== null) throw new OutboundRefusedError(refusal);
      request = new Request(next, {
        method: request.method,
        headers: request.headers,
      });
    }
  };
}
