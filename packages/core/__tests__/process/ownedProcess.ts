import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { errorCodeSchema } from '../../src/schemas.ts';
import { CHECKOUT } from './checkout.ts';

export const CHILD_TIMEOUT_MS = 30_000;
export const PROCESS_TEST_TIMEOUT_MS = 60_000;
export const REAP_MS = 2000;
const REAP_POLL_MS = 50;
export const OBSERVE_SURVIVORS_MS = 2000;
const OBSERVE_POLL_MS = 50;
const OBSERVE_INSPECT_MS = 250;
const OWN_MARKER = /^own=(\d+)$/gm;

export const REPOSITORY_ROOT = CHECKOUT;
export const GUARDED_NODE_OPTIONS = [
  'node_modules/tsx/dist/loader.mjs',
  'packages/core/__tests__/egress/egressSetup.ts',
  'packages/core/__tests__/process/denyRepositoryEnv.ts',
]
  .map((path) => `--import ${join(CHECKOUT, path)}`)
  .join(' ');

export function withGuard(nodeOptions: string | undefined) {
  return nodeOptions?.includes(GUARDED_NODE_OPTIONS) === true
    ? nodeOptions
    : [GUARDED_NODE_OPTIONS, nodeOptions].filter(Boolean).join(' ');
}

export const NO_INFRA_FILE = join(
  tmpdir(),
  `openlisten-absent-${randomUUID()}.env`,
);

export const owned = new Set<number>();

export interface GroupOps {
  signal: (pid: number) => 'sent' | 'gone' | 'denied';
  members: (pid: number, timeoutMs: number) => string[];
}

export interface ProcessIdentity {
  pid: number;
  ppid: number;
  pgid: number;
  state: string;
  command: string;
}

export interface SurvivorObservation extends ProcessIdentity {
  outcome: 'disappeared' | 'zombie' | 'live' | 'inspection-failed';
  elapsedMs: number;
}

export interface SurvivorReport {
  status: 'captured' | 'none-captured' | 'inspection-failed';
  elapsedMs: number;
  members: SurvivorObservation[];
}

export type GroupInspector = (
  pid: number,
  timeoutMs: number,
) => ProcessIdentity[];

export interface RunOptions {
  timeoutMs?: number;
  ops?: GroupOps;
  until?: RegExp;
  onOutput?: (text: string) => void;
  observe?: boolean;
  inspect?: GroupInspector;
  groups?: () => number[];
}

export function signalGroup(pid: number): 'sent' | 'gone' | 'denied' {
  try {
    process.kill(-pid, 'SIGKILL');
    return 'sent';
  } catch (error) {
    const code = errorCodeSchema.safeParse(error).data?.code;
    if (code === 'ESRCH') return 'gone';
    if (code === 'EPERM') return 'denied';
    throw error;
  }
}

function groupStates(pid: number, timeoutMs: number) {
  return execFileSync('ps', ['-A', '-o', 'pgid=,stat='], {
    encoding: 'utf8',
    timeout: timeoutMs,
  })
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([group]) => group === String(pid))
    .map(([, stat]) => stat ?? '');
}

const realOps: GroupOps = { signal: signalGroup, members: groupStates };

function groupIdentities(pid: number, timeoutMs: number): ProcessIdentity[] {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid=,pgid=,stat=,comm='], {
    encoding: 'utf8',
    timeout: timeoutMs,
  })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, member, parent, group, state, command]) => ({
      pid: Number(member),
      ppid: Number(parent),
      pgid: Number(group),
      state: state ?? '',
      command: basename((command ?? '').trim()),
    }))
    .filter((member) => member.pgid === pid);
}

export async function observeSurvivors(
  pid: number,
  inspect: GroupInspector = groupIdentities,
  limitMs = OBSERVE_SURVIVORS_MS,
): Promise<SurvivorReport> {
  const started = Date.now();
  const deadline = started + limitMs;
  const elapsed = () => Date.now() - started;
  let found: ProcessIdentity[];
  try {
    found = inspect(pid, limitMs).filter(
      (member) => !member.state.startsWith('Z'),
    );
  } catch {
    return { status: 'inspection-failed', elapsedMs: elapsed(), members: [] };
  }
  if (found.length === 0)
    return { status: 'none-captured', elapsedMs: elapsed(), members: [] };
  const members: SurvivorObservation[] = found.map((member) => ({
    ...member,
    outcome: 'live',
    elapsedMs: elapsed(),
  }));
  while (
    Date.now() < deadline &&
    members.some((entry) => entry.outcome === 'live')
  ) {
    await delay(OBSERVE_POLL_MS);
    const remaining = deadline - Date.now();
    if (remaining < OBSERVE_INSPECT_MS) break;
    let states: Map<number, string>;
    try {
      states = new Map(
        inspect(pid, remaining).map((member) => [member.pid, member.state]),
      );
    } catch {
      for (const entry of members)
        if (entry.outcome === 'live') {
          entry.outcome = 'inspection-failed';
          entry.elapsedMs = elapsed();
        }
      break;
    }
    for (const entry of members) {
      if (entry.outcome !== 'live') continue;
      const state = states.get(entry.pid);
      if (state === undefined) entry.outcome = 'disappeared';
      else if (state.startsWith('Z')) entry.outcome = 'zombie';
      entry.elapsedMs = elapsed();
    }
  }
  return { status: 'captured', elapsedMs: elapsed(), members };
}

export async function reapGroup(pid: number, ops = realOps, limitMs = REAP_MS) {
  const deadline = Date.now() + limitMs;
  while (ops.signal(pid) !== 'gone') {
    const states = ops.members(pid, Math.max(1, deadline - Date.now()));
    if (states.length > 0 && states.every((stat) => stat.startsWith('Z')))
      return;
    if (Date.now() > deadline)
      throw new Error(`Process group ${String(pid)} is still running`);
    await delay(REAP_POLL_MS);
  }
}

export async function reapOwned() {
  await Promise.all(
    [...owned].map(async (pid) => {
      await reapGroup(pid);
      owned.delete(pid);
    }),
  );
}

export function liveProcess(pid: number) {
  const { stdout, error } = spawnSync(
    'ps',
    ['-o', 'stat=', '-p', String(pid)],
    { encoding: 'utf8', timeout: REAP_MS },
  );
  if (error !== undefined) throw error;
  const stat = stdout.trim();
  return stat !== '' && !stat.startsWith('Z');
}

export function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  {
    timeoutMs = CHILD_TIMEOUT_MS,
    ops = realOps,
    until,
    onOutput,
    observe = false,
    inspect = groupIdentities,
    groups = () => [],
  }: RunOptions = {},
) {
  const child = spawn(command, args, {
    cwd,
    env: { ...env, NODE_OPTIONS: withGuard(env.NODE_OPTIONS) },
    detached: true,
  });
  child.stdin.end();
  const { pid } = child;
  if (pid !== undefined) owned.add(pid);
  let output = '';
  return new Promise<{
    code: number | null;
    output: string;
    survivors: number;
    groupCounts: { group: number; live: number }[];
    observed: SurvivorReport | null;
  }>((done, fail) => {
    let settled = false;
    let stopping = false;
    const stop = () => {
      if (stopping || pid === undefined) return;
      stopping = true;
      reapGroup(pid, ops).catch(fail);
    };
    const killer = setTimeout(stop, timeoutMs);
    const collect = (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      onOutput?.(text);
      for (const [, adopted] of output.matchAll(OWN_MARKER))
        owned.add(Number(adopted));
      if (until?.test(output)) stop();
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(killer);
      if (pid === undefined) {
        done({ code, output, survivors: 0, groupCounts: [], observed: null });
        return;
      }
      const live = (group: number) =>
        ops.members(group, REAP_MS).filter((stat) => !stat.startsWith('Z'))
          .length;
      Promise.resolve()
        .then(() => ({
          survivors: live(pid),
          groupCounts: groups().map((group) => ({ group, live: live(group) })),
        }))
        .then(async ({ survivors, groupCounts }) => {
          let observed: SurvivorReport | null = null;
          try {
            if (observe && survivors > 0)
              observed = await observeSurvivors(pid, inspect);
          } finally {
            await reapGroup(pid, ops);
            owned.delete(pid);
          }
          done({ code, output, survivors, groupCounts, observed });
        })
        .catch(fail);
    };
    child.once('error', (error) => {
      output += error.message;
      finish(null);
    });
    child.once('exit', finish);
  });
}
