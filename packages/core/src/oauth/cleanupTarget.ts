import type { ConnectionDetails, StagedConnection } from '../types.ts';

export function cleanupTarget(
  source: ConnectionDetails | StagedConnection,
): string | null {
  if (source.provider === 'slack')
    return `${source.teamName} · ${source.channelName}`;
  if (source.provider === 'discord')
    return `Server ID ${source.guildId} · Channel ID ${source.channelId}`;
  if ('organizationName' in source)
    return `${source.organizationName} · ${source.teamName}`;
  return null;
}
