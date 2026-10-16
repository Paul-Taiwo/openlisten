import type { ConnectionKey, ConnectionsData } from '../types.ts';

export function priceHelp(data: ConnectionsData, name: ConnectionKey): string {
  const fallback = data.instance?.prices[name];
  const source =
    fallback === undefined
      ? 'Dollars. No instance default.'
      : `Dollars. Instance default: $${fallback}.`;
  return data.stored.includes(name)
    ? `${source} This workspace’s own price is used. Clear it to follow the instance default.`
    : `${source} Used for budget estimates.`;
}
