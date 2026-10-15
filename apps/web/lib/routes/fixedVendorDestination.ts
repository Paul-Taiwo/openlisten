import type { OutputConfig } from '@openlisten/outputs';

import { VENDOR_WEBHOOKS } from '../constants.ts';

export function fixedVendorDestination(output: OutputConfig): boolean {
  if (output.kind === 'linear') return true;
  if (output.kind === 'webhook') return false;
  const rule = VENDOR_WEBHOOKS[output.kind];
  try {
    const url = new URL(output.webhookUrl);
    return (
      url.protocol === 'https:' &&
      url.port === '' &&
      url.username === '' &&
      url.password === '' &&
      rule.hosts.some((host) => host === url.hostname) &&
      url.pathname.startsWith(rule.path)
    );
  } catch {
    return false;
  }
}
