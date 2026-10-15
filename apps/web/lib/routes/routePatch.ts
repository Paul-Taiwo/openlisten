import type { OutputPatch } from '@openlisten/outputs';

import type { RouteDraft } from '../types.ts';

export function routePatch(route: RouteDraft): OutputPatch {
  const url = route.url.trim();
  switch (route.kind) {
    case 'slack':
    case 'discord':
      return { kind: route.kind, webhookUrl: url };
    case 'webhook':
      return { kind: 'webhook', url, secret: route.secret };
    case 'linear':
      return {
        kind: 'linear',
        apiKey: route.apiKey.trim(),
        teamId: route.teamId.trim(),
      };
  }
}
