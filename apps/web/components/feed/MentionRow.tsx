import { cn } from 'cn';
import { STATE_PENDING } from '../../lib/constants.ts';
import { labelName } from '../../lib/feed/labelName.ts';
import type { FeedMention } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { SourceMark } from './SourceMark.tsx';

export function MentionRow({
  mention,
  selected,
  pending,
  onSelect,
  onToggleHandled,
  onToggleDismissed,
  onUndo,
  onRelabel,
}: {
  mention: FeedMention;
  selected: boolean;
  pending: boolean;
  onSelect: () => void;
  onToggleHandled: () => void;
  onToggleDismissed: () => void;
  onUndo: () => void;
  onRelabel: () => void;
}) {
  if (pending) {
    return (
      <div
        role="status"
        className="flex h-11 items-center justify-between border-b bg-fill px-4 text-xs text-muted-foreground"
      >
        <span className="flex items-center gap-2">
          <Icon name="check" className="size-3" />
          {STATE_PENDING[mention.state]}
        </span>
        <button
          type="button"
          onClick={onUndo}
          className="rounded-md px-2 py-1 font-medium text-ink hover:bg-hover"
        >
          Undo
        </button>
      </div>
    );
  }
  const { label, parentLabel } = mention;
  return (
    <div
      className={cn(
        'group relative border-b bg-pane hover:bg-hover sm:pr-(--row-tools-gutter)',
        selected &&
          'sm:bg-selected sm:shadow-[inset_2px_0_0_0_var(--accent)] sm:hover:bg-selected',
      )}
    >
      <button
        data-mention-id={mention.id}
        type="button"
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        className="grid w-full grid-cols-[24px_minmax(0,1fr)] items-start gap-3 p-4 text-left outline-offset-[-2px]"
      >
        <SourceMark sourceType={mention.sourceType} className="mt-0.5" />
        <span className="min-w-0">
          <span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 leading-[1.4] max-sm:grid-cols-1 max-sm:gap-1">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="truncate font-medium">{mention.author}</span>
              <span className="shrink-0 text-xs leading-[1.4] text-muted-foreground">
                {mention.age}
              </span>
            </span>
            <span
              className={cn(
                'grid grid-cols-[minmax(var(--label-slot),auto)_var(--score-slot)_var(--check-slot)] items-center gap-1 max-sm:grid-cols-[minmax(0,1fr)_var(--score-slot)_var(--check-slot)]',
                label === null && mention.relevance === null && 'max-sm:hidden',
              )}
            >
              {label === null || parentLabel === null ? (
                <span />
              ) : (
                <span
                  className="intent-chip justify-self-end text-xs whitespace-nowrap max-sm:justify-self-start"
                  data-intent={parentLabel}
                  data-label={label}
                >
                  {labelName(label)}
                </span>
              )}
              <span className="font-mono text-xs text-muted-foreground">
                {mention.relevance === null ? '' : String(mention.relevance)}
              </span>
              <span className="text-brand max-sm:invisible">
                {selected ? <Icon name="check" className="size-3" /> : null}
              </span>
            </span>
          </span>
          <span className="mt-2 line-clamp-2 text-muted-foreground">
            {mention.text}
          </span>
        </span>
      </button>
      <div
        className={cn(
          'absolute top-3 right-0.5 hidden flex-col gap-1 rounded-[5px] bg-fill px-0.5 sm:group-hover:flex sm:group-focus-within:flex',
        )}
      >
        <button
          type="button"
          aria-label={`${mention.state === 'handled' ? 'Reopen' : 'Mark handled'}: ${mention.author ?? 'mention'}`}
          onClick={onToggleHandled}
          className="grid size-8 place-items-center rounded-md hover:bg-hover"
        >
          <Icon name="check" className="size-3" />
        </button>
        <button
          type="button"
          aria-label={`${mention.state === 'dismissed' ? 'Reopen' : 'Dismiss'}: ${mention.author ?? 'mention'}`}
          onClick={onToggleDismissed}
          className="grid size-8 place-items-center rounded-md hover:bg-hover"
        >
          <Icon name="x" className="size-3" />
        </button>
        <button
          type="button"
          aria-label={`Relabel: ${mention.author ?? 'mention'}`}
          onClick={onRelabel}
          className="grid size-8 place-items-center rounded-md hover:bg-hover"
        >
          <Icon name="pencil-simple" className="size-3" />
        </button>
      </div>
    </div>
  );
}
