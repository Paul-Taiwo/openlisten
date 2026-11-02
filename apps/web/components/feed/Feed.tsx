'use client';

import { useState } from 'react';

import type {
  FeedMention,
  FeedParams,
  FilterOptions,
  LabelOption,
} from '../../lib/types.ts';
import { FeedBody } from './FeedBody.tsx';
import { FeedToolbar } from './FeedToolbar.tsx';

export function Feed({
  listKey,
  projectId,
  initial,
  focusId,
  missingMention,
  params,
  labelOptions,
  filterOptions,
}: {
  listKey: string;
  projectId: string;
  initial: FeedMention[];
  focusId: string | null;
  missingMention: boolean;
  params: FeedParams;
  labelOptions: LabelOption[];
  filterOptions: FilterOptions;
}) {
  const [grouped, setGrouped] = useState(false);
  return (
    <div className="flex min-h-0 grow flex-col">
      <h1 className="sr-only">Mentions</h1>
      <FeedToolbar
        params={params}
        options={filterOptions}
        grouped={grouped}
        onGroupedChange={setGrouped}
      />
      <FeedBody
        key={listKey}
        projectId={projectId}
        initial={initial}
        focusId={focusId}
        missingMention={missingMention}
        params={params}
        labelOptions={labelOptions}
        grouped={grouped}
      />
    </div>
  );
}
