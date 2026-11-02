import 'server-only';

import { serverRedis } from './serverRedis.ts';

const RESERVE = `
for _, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[1]) then return 0 end
end
for _, key in ipairs(KEYS) do
  redis.call('INCR', key)
  if redis.call('TTL', key) < 0 then redis.call('EXPIRE', key, ARGV[2]) end
end
return 1
`;

export async function reserveScopedLimit(
  key: string,
  workspaceId: string,
  max: number,
  windowSeconds: number,
): Promise<boolean> {
  const keys = [key, `${key}:workspace:${workspaceId}`];
  const allowed = await serverRedis().eval(
    RESERVE,
    keys.length,
    ...keys,
    max,
    windowSeconds,
  );
  return allowed === 1;
}
