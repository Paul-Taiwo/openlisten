import type { ConnectionKey, ConnectionsData } from '../types.ts';

export function priceHelp(data: ConnectionsData, name: ConnectionKey): string {
  const fallback = data.adminAi?.prices[name];
  if (fallback === undefined)
    return 'Required to cap spend. In dollars, from your provider’s pricing page.';
  const source = `Dollars. Admin default: $${fallback}.`;
  return data.stored.includes(name)
    ? `${source} This workspace’s own price is used. Clear it to follow the admin default.`
    : `${source} Used for budget estimates.`;
}
