import type { ManualOutputConfig } from '@openlisten/outputs';

import type { RouteDraft } from '../types.ts';

export function routeOutput(route: RouteDraft): ManualOutputConfig | null {
  const url = route.url.trim();
  switch (route.kind) {
    case 'slack':
    case 'discord':
      return url === '' ? null : { kind: route.kind, webhookUrl: url };
    case 'webhook':
      return url === '' || route.secret === ''
        ? null
        : { kind: 'webhook', url, secret: route.secret };
    case 'linear':
      return route.apiKey.trim() === '' || route.teamId.trim() === ''
        ? null
        : {
            kind: 'linear',
            apiKey: route.apiKey.trim(),
            teamId: route.teamId.trim(),
          };
  }
}
