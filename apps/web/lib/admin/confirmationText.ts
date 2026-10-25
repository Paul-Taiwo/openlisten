import { NETWORK_COPY } from '../constants.ts';
import type { NetworkConfirmation } from '../types.ts';
import { destinationUrl } from './destinationUrl.ts';

export function confirmationText(
  { proposal, risks, addresses }: NetworkConfirmation,
  workspaceName: string,
): { title: string; body: string } {
  return {
    title: `Allow ${workspaceName} to reach ${destinationUrl(proposal.scheme, proposal.host, proposal.port)}.`,
    body: [
      risks.includes('range') && addresses !== null && proposal.cidr !== null
        ? `It covers all ${addresses} addresses in ${proposal.cidr}.`
        : null,
      risks.includes('cleartext') ? NETWORK_COPY.cleartext : null,
      NETWORK_COPY.closing,
    ]
      .filter((line) => line !== null)
      .join(' '),
  };
}
