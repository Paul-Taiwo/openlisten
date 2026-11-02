import type { Redis } from 'ioredis';

export async function rotateWorkspaces(
  redis: Redis,
  key: string,
  workspaces: string[],
  limit: number,
): Promise<string[]> {
  if (workspaces.length <= limit) return workspaces;
  const ordered = workspaces.toSorted();
  const cursor = await redis.get(key);
  const start =
    cursor === null
      ? 0
      : ordered.findIndex((workspaceId) => workspaceId > cursor);
  const from = start === -1 ? 0 : start;
  const served = [...ordered.slice(from), ...ordered.slice(0, from)].slice(
    0,
    limit,
  );
  const last = served.at(-1);
  if (last !== undefined) await redis.set(key, last);
  return served;
}
