import { formatCents } from '../format/formatCents.ts';
import { formatDate } from '../format/formatDate.ts';
import type { ReadyPreview } from '../types.ts';

function sampleTime(sampledAt: string): string {
  return `${formatDate(new Date(sampledAt), 'UTC', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })} UTC`;
}

export function previewNote(preview: ReadyPreview): string {
  switch (preview.status) {
    case 'none':
      return 'No cost preview run';
    case 'expired':
      return `The cost preview from ${sampleTime(preview.sampledAt)} has expired. Use Edit to run a new one.`;
    case 'changed':
      return `The query or X settings changed after the cost preview from ${sampleTime(preview.sampledAt)}. Use Edit to run a new one.`;
    case 'fresh':
      return `Estimated ${formatCents(preview.estimatedMonthlyCostUsd)} / month${
        preview.lowerBound ? ' or more' : ''
      } for the whole query. Sampled ${sampleTime(preview.sampledAt)}.`;
  }
}
