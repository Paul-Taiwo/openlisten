'use client';

import {
  CHECKBOX_CLASS,
  SELECT_CLASS,
  SOURCE_NAMES,
  SOURCE_TYPES,
} from '../../lib/constants.ts';
import type { LabelOption, RouteDraft } from '../../lib/types.ts';
import { Label } from '../ui/label.tsx';
import { SetupField } from './SetupField.tsx';

export function RouteFilters({
  route,
  onChange,
  labels,
  disabled,
}: {
  route: Pick<
    RouteDraft,
    'kind' | 'label' | 'minRelevance' | 'source' | 'briefs'
  >;
  onChange: (patch: Partial<RouteDraft>) => void;
  labels: LabelOption[];
  disabled: boolean;
}) {
  return (
    <>
      <div className="mt-[18px] grid gap-[18px] lg:grid-cols-2 lg:gap-6">
        <div className="grid content-start gap-[7px]">
          <Label htmlFor="route-label" className="leading-normal font-medium">
            Label
          </Label>
          <select
            id="route-label"
            disabled={disabled}
            value={route.label}
            onChange={(event) => {
              onChange({ label: event.target.value });
            }}
            className={SELECT_CLASS}
          >
            <option value="">All labels</option>
            {labels.map((label) => (
              <option key={label.id} value={label.id}>
                {label.name}
              </option>
            ))}
          </select>
        </div>
        <SetupField
          id="route-minRelevance"
          label="Minimum relevance"
          type="number"
          help="Only send mentions at or above this score. Leave blank to use no relevance threshold."
          disabled={disabled}
          value={route.minRelevance}
          onChange={(event) => {
            onChange({ minRelevance: event.target.value });
          }}
        />
      </div>
      <div className="mt-[18px] grid content-start gap-[7px]">
        <Label htmlFor="route-source" className="leading-normal font-medium">
          Source
        </Label>
        <select
          id="route-source"
          disabled={disabled}
          value={route.source}
          onChange={(event) => {
            onChange({ source: event.target.value });
          }}
          className={SELECT_CLASS}
        >
          <option value="">All sources</option>
          {SOURCE_TYPES.map((type) => (
            <option key={type} value={type}>
              {SOURCE_NAMES[type]}
            </option>
          ))}
        </select>
      </div>
      {route.kind === 'linear' ? null : (
        <label className="flex items-center gap-2 py-2.5">
          <input
            type="checkbox"
            checked={route.briefs}
            disabled={disabled}
            onChange={(event) => {
              onChange({ briefs: event.target.checked });
            }}
            className={CHECKBOX_CLASS}
          />
          Send the daily brief to this destination
        </label>
      )}
    </>
  );
}
