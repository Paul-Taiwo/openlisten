import type { ConnectionKey, ConnectionsData } from '../types.ts';

export function priceHelp(data: ConnectionsData, name: ConnectionKey): string {
  const fallback = data.adminAi?.prices[name];
  const source =
    fallback === undefined
      ? 'Dollars. No default.'
      : `Dollars. Admin default: $${fallback}.`;
  return data.stored.includes(name)
    ? `${source} This workspace’s own price is used. Clear it to follow the admin default.`
    : `${source} Used for budget estimates.`;
}
