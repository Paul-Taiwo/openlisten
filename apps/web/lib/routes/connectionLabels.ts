import type { ConnectionDetails } from '@openlisten/core';

export function connectionLabels(details: ConnectionDetails | null): {
  account: string;
  target: string;
} {
  if (details === null) return { account: '', target: '' };
  if (details.provider === 'slack')
    return { account: details.teamName, target: details.channelName };
  if (details.provider === 'discord')
    return {
      account: `Server ID ${details.guildId}`,
      target: `Channel ID ${details.channelId}`,
    };
  return { account: details.organizationName, target: details.teamName };
}
