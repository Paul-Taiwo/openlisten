import { formatCents } from '../../lib/format/formatCents.ts';
import type { PreviewEstimateView } from '../../lib/types.ts';

export function PreviewEstimate({ preview }: { preview: PreviewEstimateView }) {
  return (
    <div className="mt-5 rounded-md bg-fill p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          Estimated {formatCents(preview.estimatedMonthlyCostUsd)} / month
          {preview.lowerBound ? ' or more' : ''} for the whole query
        </h2>
        <span className="rounded-sm bg-paper px-2 py-1 text-xs font-medium text-brand">
          {preview.estimatedMonthlyCostUsd <= preview.capUsd
            ? `Within ${formatCents(preview.capUsd)} cap`
            : `Over the ${formatCents(preview.capUsd)} cap`}
        </span>
      </div>
      <p className="mt-2.5 text-xs text-muted-foreground">
        From one small sample of recent posts at the current price. Real volume
        can change. Polling stops at the cap. The poll interval changes how
        quickly posts arrive, not this estimate.
      </p>
    </div>
  );
}
