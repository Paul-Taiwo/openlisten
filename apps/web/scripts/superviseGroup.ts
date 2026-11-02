import type { ChildProcess } from 'node:child_process';
import { constants } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

import { safeErrorDiagnostic } from '@openlisten/core';

import type {
  GroupSignalOutcome,
  SuperviseGroupOptions,
  SupervisionState,
} from '../lib/types.ts';
import { liveGroupMembers } from './liveGroupMembers.ts';

const SIGNALS = ['SIGINT', 'SIGTERM'] as const;
const SIGNAL_EXIT_BASE = 128;
const SUPERVISION_FAILED = 1;
const DRAIN_MS = 10_000;
const SHUTDOWN_MS = 15_000;
const KILL_CONFIRM_MS = 2000;
const POLL_MS = 50;
const INSPECT_MS = 1000;

function signalGroup(
  group: number,
  signal: NodeJS.Signals,
): GroupSignalOutcome {
  try {
    process.kill(-group, signal);
    return 'sent';
  } catch (error) {
    return safeErrorDiagnostic(error).code === 'ESRCH' ? 'gone' : 'failed';
  }
}

export async function superviseGroup({
  start,
  onError,
  signals = process,
  drainMs = DRAIN_MS,
  shutdownMs = SHUTDOWN_MS,
  killConfirmMs = KILL_CONFIRM_MS,
  inspect = liveGroupMembers,
  send = signalGroup,
}: SuperviseGroupOptions): Promise<number> {
  let child: ChildProcess;
  try {
    child = start();
  } catch (error) {
    const { name, code } = safeErrorDiagnostic(error);
    onError(new Error(`${name} ${code}`));
    return SUPERVISION_FAILED;
  }
  const exited = new Promise<number>((settle) => {
    child.once('error', (error) => {
      onError(error);
      settle(SUPERVISION_FAILED);
    });
    child.once('exit', (code, signal) => {
      settle(
        signal === null
          ? (code ?? SUPERVISION_FAILED)
          : SIGNAL_EXIT_BASE + constants.signals[signal],
      );
    });
  });
  const group = child.pid;
  if (group === undefined) return exited;

  const inspectWithin = async (limitMs: number) => {
    const timer = new AbortController();
    try {
      return await Promise.race([
        Promise.resolve()
          .then(() => inspect(group, limitMs))
          .then((live) => (live === 0 ? 'drained' : 'live')),
        delay(limitMs, 'unconfirmed' as const, { signal: timer.signal }),
      ]);
    } catch {
      return 'unconfirmed';
    } finally {
      timer.abort();
    }
  };
  const until = async (
    deadline: number,
    retryFailedInspection: boolean,
  ): Promise<'drained' | 'live'> => {
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return 'live';
      const observed = await inspectWithin(Math.min(INSPECT_MS, remaining));
      if (observed === 'drained' && Date.now() <= deadline) return 'drained';
      if (observed === 'unconfirmed' && !retryFailedInspection) return 'live';
      await delay(Math.min(POLL_MS, Math.max(0, deadline - Date.now())));
    }
  };
  const force = async () => {
    if (send(group, 'SIGKILL') !== 'failed')
      await until(Date.now() + killConfirmMs, true);
    return SUPERVISION_FAILED;
  };

  const state: SupervisionState = {
    signalFailed: false,
    shutdownDeadline: null,
  };
  let beginShutdown: () => void = () => undefined;
  const shutdownStarted = new Promise<void>((begin) => {
    beginShutdown = begin;
  });
  const shutdown = new AbortController();
  const handlers = SIGNALS.map((signal) => {
    const handler = () => {
      if (send(group, signal) === 'failed') state.signalFailed = true;
      if (state.shutdownDeadline === null) {
        state.shutdownDeadline = Date.now() + shutdownMs;
        beginShutdown();
      }
    };
    signals.on(signal, handler);
    return [signal, handler] as const;
  });
  const stopOnExit = () => {
    send(group, 'SIGKILL');
  };
  process.on('exit', stopOnExit);
  try {
    const first = await Promise.race([
      exited,
      shutdownStarted
        .then(() =>
          delay(shutdownMs, 'expired' as const, { signal: shutdown.signal }),
        )
        .catch(() => 'aborted' as const),
    ]);
    if (first === 'expired' || first === 'aborted') return await force();
    const deadline = Math.min(
      Date.now() + drainMs,
      state.shutdownDeadline ?? Number.POSITIVE_INFINITY,
    );
    if ((await until(deadline, false)) === 'live' || state.signalFailed)
      return await force();
    return first;
  } finally {
    shutdown.abort();
    for (const [signal, handler] of handlers) signals.off(signal, handler);
    process.off('exit', stopOnExit);
  }
}
