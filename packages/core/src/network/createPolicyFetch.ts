import { Agent, fetch, Headers, Request, type Response } from 'undici';

import { isIP } from 'node:net';

import {
  OUTBOUND_BODY_CHUNK_BYTES,
  OUTBOUND_CONNECTIONS_PER_ORIGIN,
  OUTBOUND_KEEP_ALIVE_MAX_MS,
  OUTBOUND_KEEP_ALIVE_MS,
  OUTBOUND_MAX_DISPATCHERS,
  OUTBOUND_MAX_ORIGINS_PER_AGENT,
  OUTBOUND_MAX_REDIRECTS,
  OUTBOUND_MAX_RESPONSE_BYTES,
  OUTBOUND_READ_METHODS,
  REDIRECT_STATUSES,
  OUTBOUND_EXCEPTION_CONNECTIONS,
  OUTBOUND_EXCEPTION_KEEP_ALIVE_MS,
  OUTBOUND_CROSS_ORIGIN_HEADERS,
} from '../constants.ts';
import type {
  OutboundScope,
  PolicyFetchOptions,
  PolicySnapshot,
  OutboundFetch,
} from '../types.ts';
import { bareHost } from './bareHost.ts';
import { classifyAddress } from './classifyAddress.ts';
import { decideOutbound } from './decideOutbound.ts';
import { guardedConnector } from './guardedConnector.ts';
import { loadPolicySnapshot } from './loadPolicySnapshot.ts';
import { OutboundRefusedError } from './outboundRefusedError.ts';
import { outboundTarget } from './outboundTarget.ts';

const publicAgents = new Map<string, Agent>();

function scopeKey(scope: OutboundScope): string {
  return scope.kind === 'admin' ? 'admin' : `workspace:${scope.workspaceId}`;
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

function provenance(error: unknown, sent: boolean): unknown {
  if (!(error instanceof OutboundRefusedError)) return error;
  return sent
    ? new OutboundRefusedError(error.kind, error.reason, true, { cause: error })
    : new OutboundRefusedError(error.kind, error.reason, false);
}

function tooLarge(): OutboundRefusedError {
  return new OutboundRefusedError(
    'size',
    `the response is larger than ${String(OUTBOUND_MAX_RESPONSE_BYTES)} bytes`,
  );
}

function globalBody(
  body: Response['body'],
): globalThis.ReadableStream<Uint8Array> | null {
  if (body === null) return null;
  const reader = body.getReader({ mode: 'byob' });
  let received = 0;
  return new globalThis.ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await reader.read(
        new Uint8Array(OUTBOUND_BODY_CHUNK_BYTES),
      );
      if (chunk.done) {
        controller.close();
        return;
      }
      received += chunk.value.byteLength;
      if (received > OUTBOUND_MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw tooLarge();
      }
      controller.enqueue(chunk.value);
    },
    cancel(reason: unknown) {
      return reader.cancel(reason);
    },
  });
}

function insecureCredentials(): OutboundRefusedError {
  return new OutboundRefusedError(
    'insecure',
    'credentials are never sent over plain http',
  );
}

function readMethod(method: string): boolean {
  return OUTBOUND_READ_METHODS.some((read) => read === method);
}

function crossOriginHeaders(headers: Headers): Headers {
  const safe = new Headers();
  for (const name of OUTBOUND_CROSS_ORIGIN_HEADERS) {
    const value = headers.get(name);
    if (value !== null) safe.set(name, value);
  }
  return safe;
}

export function createPolicyFetch(options: PolicyFetchOptions): OutboundFetch {
  const { scope } = options;
  const purpose = options.purpose ?? 'credentialed';
  const key = scopeKey(scope);
  const lease: { generation?: number; initial?: Promise<PolicySnapshot> } = {};
  const latched = { refused: false };
  const load = () => loadPolicySnapshot(scope, options.loadPolicy);
  const changed = () =>
    new OutboundRefusedError('policy', 'the network policy changed');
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
  const isException = (url: URL, exceptions: PolicySnapshot['exceptions']) =>
    exceptions.some((exception) => {
      const target = outboundTarget(
        url.protocol,
        bareHost(url.hostname),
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
    const url = new URL(request.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new OutboundRefusedError(
        'insecure',
        `${url.protocol} is not allowed`,
      );
    const providerOAuth = purpose === 'provider-oauth';
    if (
      providerOAuth &&
      (url.protocol !== 'https:' ||
        url.port !== '' ||
        url.username !== '' ||
        url.password !== '')
    )
      throw new OutboundRefusedError(
        'insecure',
        'provider requests use https on port 443 only',
      );
    const cleartextCredentials =
      url.protocol === 'http:' && purpose === 'credentialed';
    const exceptions = providerOAuth
      ? []
      : cleartextCredentials
        ? snapshot.exceptions.filter(
            ({ address }) => classifyAddress(address) === 'exception',
          )
        : snapshot.exceptions;
    const exception = isException(url, exceptions);
    const host = bareHost(url.hostname);
    if (isIP(host) !== 0) {
      const target = outboundTarget(url.protocol, host, url.port, host);
      const decision = decideOutbound(scope, exceptions, target);
      if (!decision.allowed)
        throw cleartextCredentials &&
          decideOutbound(scope, snapshot.exceptions, target).allowed
          ? insecureCredentials()
          : new OutboundRefusedError('address', decision.reason);
    }
    if (cleartextCredentials && !exception) throw insecureCredentials();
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
  const policyFetch = async (first: Request): Promise<Response> => {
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
      const { response, exception, snapshot } = await send(
        request,
        signal,
      ).catch((error: unknown) => {
        throw provenance(error, hop > 0);
      });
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
                  : exception || isException(next, snapshot.exceptions)
                    ? 'redirects never involve a network exception'
                    : null;
      if (refusal !== null) throw new OutboundRefusedError('redirect', refusal);
      request = new Request(next, {
        method: request.method,
        headers:
          next.origin === from.origin
            ? request.headers
            : crossOriginHeaders(request.headers),
      });
    }
  };
  return async (input, init) => {
    const source = new globalThis.Request(input, init);
    const response = await policyFetch(
      new Request(source.url, {
        method: source.method,
        headers: [...source.headers],
        body: source.body === null ? null : await source.arrayBuffer(),
        signal: source.signal,
        redirect: source.redirect,
      }),
    );
    if (
      response.body !== null &&
      Number(response.headers.get('content-length')) >
        OUTBOUND_MAX_RESPONSE_BYTES
    ) {
      await response.body.cancel();
      throw tooLarge();
    }
    return new globalThis.Response(globalBody(response.body), {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers],
    });
  };
}
