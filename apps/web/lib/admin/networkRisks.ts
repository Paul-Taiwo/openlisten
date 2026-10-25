import type { NetworkProposal, NetworkRisk } from '../types.ts';

export function networkRisks(proposal: NetworkProposal): NetworkRisk[] {
  const risks: NetworkRisk[] = [];
  if (proposal.cidr !== null) risks.push('range');
  if (proposal.scheme === 'http') risks.push('cleartext');
  return risks;
}
