import type { ReactNode } from 'react';

import { plural } from '../../lib/format/plural.ts';
import type { InstanceImpact } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';

export function ImpactNotice({
  impact,
  children,
}: {
  impact: InstanceImpact;
  children: ReactNode;
}) {
  const lines =
    impact.kind === 'packs'
      ? [
          `${plural(impact.projects, 'project uses', 'projects use')} a pack you’re turning off. They keep it selected and continue without it until you turn it back on, from the next settings refresh.`,
        ]
      : [
          impact.counts.workspaces > 0
            ? `${plural(impact.counts.workspaces, 'workspace', 'workspaces')} will run at the new limit. Saved values are kept.`
            : null,
          impact.counts.projects > 0
            ? `${plural(impact.counts.projects, 'project cap', 'project caps')} will be held at the new maximum.`
            : null,
          impact.counts.sources > 0
            ? `${plural(impact.counts.sources, 'source', 'sources')} will poll at the new shortest interval.`
            : null,
          impact.counts.unavailableModels > 0
            ? `${plural(impact.counts.unavailableModels, 'workspace uses', 'workspaces use')} a Jev model you removed. Their AI setup stops working until they choose another.`
            : null,
        ].filter((line) => line !== null);
  return (
    <div role="alert" className="scope-note mt-6 flex-wrap">
      <Icon name="shield-check" className="shrink-0 text-brand" />
      <p className="min-w-0 grow">{lines.join(' ')}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
