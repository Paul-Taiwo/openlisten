import type { FeedParams } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export function FeedEmpty({
  params,
  handledAll,
  onClear,
  onShowAll,
}: {
  params: FeedParams;
  handledAll: boolean;
  onClear: () => void;
  onShowAll: () => void;
}) {
  const filtered =
    params.q !== '' ||
    params.label !== null ||
    params.source !== null ||
    params.min !== 0 ||
    params.status !== 'open';
  let title = 'Your listening desk is ready';
  let body = 'Your sources are polling. New matching posts will appear here.';
  let action: (() => void) | null = null;
  if (handledAll) {
    title = 'All visible mentions handled';
    body = 'Widen the filter to see more conversations.';
    action = onShowAll;
  } else if (filtered) {
    title = 'No matching mentions';
    body = 'Try a wider filter or include another status.';
    action = onClear;
  }
  return (
    <div className="border-t p-8 max-sm:p-4">
      <h3 className="mb-2 text-xl font-medium">{title}</h3>
      <p className="mt-2 text-base leading-[1.6] text-muted-foreground">
        {body}
      </p>
      {action === null ? null : (
        <Button
          variant="ghost"
          className="mt-4 h-8 text-muted-foreground"
          onClick={action}
        >
          Show all mentions
          <Icon name="arrow-right" className="size-3" />
        </Button>
      )}
    </div>
  );
}
