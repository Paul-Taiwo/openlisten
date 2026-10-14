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
  initial,
  params,
  labelOptions,
  filterOptions,
}: {
  listKey: string;
  initial: FeedMention[];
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
        initial={initial}
        params={params}
        labelOptions={labelOptions}
        grouped={grouped}
      />
    </div>
  );
}
