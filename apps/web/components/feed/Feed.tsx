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
import { NewMentionsButton } from './NewMentionsButton.tsx';

export function Feed({
  listKey,
  projectId,
  initial,
  focusId,
  missingMention,
  params,
  labelOptions,
  filterOptions,
  since,
}: {
  listKey: string;
  projectId: string;
  initial: FeedMention[];
  focusId: string | null;
  missingMention: boolean;
  params: FeedParams;
  labelOptions: LabelOption[];
  filterOptions: FilterOptions;
  since: string;
}) {
  const [grouped, setGrouped] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [refreshedFrom, setRefreshedFrom] = useState<string | null>(null);

  function toggleGroup(key: string) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  return (
    <div className="flex min-h-0 grow flex-col">
      <h1 className="sr-only">Mentions</h1>
      <FeedToolbar
        params={params}
        options={filterOptions}
        grouped={grouped}
        onGroupedChange={setGrouped}
      />
      <NewMentionsButton
        projectId={projectId}
        params={params}
        since={since}
        onRefresh={() => {
          setRefreshedFrom(since);
        }}
      />
      <FeedBody
        key={`${listKey}:${since}`}
        projectId={projectId}
        initial={initial}
        focusId={focusId}
        missingMention={missingMention}
        params={params}
        labelOptions={labelOptions}
        grouped={grouped}
        collapsed={collapsed}
        onToggleGroup={toggleGroup}
        focusOnMount={refreshedFrom !== null && refreshedFrom !== since}
        onFocused={() => {
          setRefreshedFrom(null);
        }}
      />
    </div>
  );
}
