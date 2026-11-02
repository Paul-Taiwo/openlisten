'use client';

import { useEffect, useState } from 'react';

import {
  ANY_FILTER,
  FEED_STATUS_NAMES,
  FEED_STATUSES,
  SEARCH_DEBOUNCE_MS,
} from '../../lib/constants.ts';
import type { FeedParams, FilterOptions } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Switch } from '../ui/switch.tsx';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group.tsx';
import { FilterMenu } from './FilterMenu.tsx';
import { FilterSheet } from './FilterSheet.tsx';
import { useFeedParams } from './useFeedParams.ts';

export function FeedToolbar({
  params,
  options,
  grouped,
  onGroupedChange,
}: {
  params: FeedParams;
  options: FilterOptions;
  grouped: boolean;
  onGroupedChange: (grouped: boolean) => void;
}) {
  const { update } = useFeedParams();
  const [query, setQuery] = useState(params.q);
  const [shownQ, setShownQ] = useState(params.q);
  const [sentQ, setSentQ] = useState(params.q);
  if (params.q !== shownQ) {
    setShownQ(params.q);
    if (params.q !== sentQ) {
      setSentQ(params.q);
      setQuery(params.q);
    }
  }

  useEffect(() => {
    if (query.trim() === params.q) return undefined;
    const timer = setTimeout(() => {
      setSentQ(query.trim());
      update({ q: query.trim() === '' ? null : query.trim() });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query, params.q, update]);

  return (
    <div className="bg-paper">
      <div className="flex h-12 items-center justify-between px-6 max-sm:h-auto max-sm:px-4 max-sm:py-3">
        <ToggleGroup
          type="single"
          value={params.status}
          onValueChange={(status) => {
            if (status !== '')
              update({ status: status === 'open' ? null : status });
          }}
          aria-label="Handled status"
          className="gap-0.5 rounded-md bg-fill p-1"
        >
          {FEED_STATUSES.map((status) => (
            <ToggleGroupItem
              key={status}
              value={status}
              className="h-8 rounded-sm px-3 text-xs font-medium first:rounded-sm last:rounded-sm data-[state=on]:bg-paper max-sm:h-10"
            >
              {FEED_STATUS_NAMES[status]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="flex gap-1">
          <button
            type="button"
            aria-pressed={params.sort === 'relevance'}
            onClick={() => {
              update({
                sort: params.sort === 'relevance' ? null : 'relevance',
              });
            }}
            className="flex h-8 items-center gap-2 rounded-md border border-field-line bg-paper px-2 text-xs font-medium hover:bg-hover max-sm:h-10"
          >
            Sort: {params.sort === 'relevance' ? 'Relevance' : 'Latest'}
            <Icon name="caret-down" className="size-3" />
          </button>
          <FilterSheet params={params} options={options} onApply={update} />
        </div>
      </div>
      <div className="flex items-center gap-2 px-6 pb-3 max-sm:flex-wrap max-sm:px-4">
        <label className="relative flex min-w-0 grow items-center">
          <span className="sr-only">Search mentions</span>
          <Icon
            name="magnifying-glass"
            className="pointer-events-none absolute left-[9px] text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            placeholder="Search mentions"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            className="feed-search h-8 w-full rounded-lg border border-field-line bg-(--field-surface) py-1 pr-3 pl-8 text-sm placeholder:text-muted-foreground max-sm:h-11 max-sm:text-[length:var(--text-input-mobile)]"
          />
        </label>
        <div className="flex gap-2">
          <FilterMenu
            label="Label"
            value={params.label ?? ANY_FILTER}
            options={options.label}
            onChange={(label) => {
              update({ label: label === ANY_FILTER ? null : label });
            }}
          />
          <FilterMenu
            label="Source"
            value={params.source ?? ANY_FILTER}
            options={options.source}
            onChange={(source) => {
              update({ source: source === ANY_FILTER ? null : source });
            }}
          />
          <FilterMenu
            label="Relevance"
            value={String(params.min)}
            options={options.relevance}
            onChange={(min) => {
              update({ min: min === '0' ? null : min });
            }}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-3 text-xs text-muted-foreground max-sm:px-4">
        <label className="flex items-center gap-[7px]">
          <Switch checked={grouped} onCheckedChange={onGroupedChange} />
          Group by intent
        </label>
        <span className="max-sm:hidden">j/k move · e handle · l relabel</span>
      </div>
    </div>
  );
}
