import { NETWORK_FIELDS } from '../constants.ts';
import type { NetworkFieldLimits, NetworkFormKey } from '../types.ts';

export function fieldError(
  key: NetworkFormKey,
  limits: NetworkFieldLimits,
): string {
  switch (key) {
    case 'label':
      return `Enter a name of up to ${String(limits.labelMax)} characters.`;
    case 'port':
      return `Use a port from 1 to ${String(limits.portMax)}. A public address on its standard port needs no approval.`;
    default:
      return NETWORK_FIELDS[key].error;
  }
}
