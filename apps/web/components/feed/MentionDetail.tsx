'use client';

import { cn } from 'cn';
import { Popover as PopoverPrimitive } from 'radix-ui';

import {
  SENTIMENT_NAMES,
  SOURCE_NAMES,
  X_DETAIL_NAME,
} from '../../lib/constants.ts';
import { highlightParts } from '../../lib/feed/highlightParts.ts';
import { labelName } from '../../lib/feed/labelName.ts';
import type { FeedMention, LabelOption } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.tsx';
import { RelabelMenu } from './RelabelMenu.tsx';
import { SourceMark } from './SourceMark.tsx';

export function MentionDetail({
  mention,
  labelOptions,
  relabelOpen,
  onRelabelOpenChange,
  onRelabel,
  onRelabelEscape,
  onRelabelClose,
  onToggleHandled,
  onToggleDismissed,
}: {
  mention: FeedMention;
  labelOptions: LabelOption[];
  relabelOpen: boolean;
  onRelabelOpenChange: (open: boolean) => void;
  onRelabel: (option: LabelOption) => void;
  onRelabelEscape: () => void;
  onRelabelClose: (() => void) | undefined;
  onToggleHandled: () => void;
  onToggleDismissed: () => void;
}) {
  const { label, parentLabel, relevance, sentiment, summary, copies } = mention;
  const sourceName =
    mention.sourceType === 'x'
      ? X_DETAIL_NAME
      : SOURCE_NAMES[mention.sourceType];
  return (
    <section aria-labelledby="selected-mention" className="p-8 max-sm:p-4">
      <h2 id="selected-mention" className="sr-only">
        Selected mention
      </h2>
      <div className="flex items-center gap-2">
        <div className="min-w-0">
          <strong className="inline-flex items-center gap-2 text-base font-medium">
            <SourceMark
              sourceType={mention.sourceType}
              className="size-[25px]"
            />
            {sourceName}
          </strong>
          <small className="mt-2 block text-xs leading-[1.4] text-muted-foreground">
            {mention.author} · {mention.age} ago
          </small>
        </div>
        <div className="ml-auto flex gap-0.5">
          <Button asChild variant="ghost" className="size-8 p-2">
            <a href="#copies" aria-label="View copies">
              <Icon name="copy" />
            </a>
          </Button>
          <Button asChild variant="ghost" className="size-8 p-2">
            <a
              href={mention.url}
              target="_blank"
              rel="noreferrer noopener"
              aria-label="Open original post"
            >
              <Icon name="arrow-square-out" />
            </a>
          </Button>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span
          className={
            label === null || parentLabel === null
              ? 'flex items-center rounded-sm bg-fill px-2 py-1 text-ink'
              : 'intent-chip flex items-center'
          }
          data-intent={parentLabel}
          data-label={label}
        >
          <RelabelMenu
            value={label}
            options={labelOptions}
            open={relabelOpen}
            onOpenChange={onRelabelOpenChange}
            onChoose={onRelabel}
            onEscape={onRelabelEscape}
            onCloseFocus={onRelabelClose}
          >
            <button
              type="button"
              aria-label={`Relabel: ${mention.author ?? 'mention'}`}
              className="flex h-8 items-center gap-1 rounded-md text-xs"
            >
              {label === null ? 'Not classified' : labelName(label)}
              <Icon name="pencil-simple" className="size-3" />
            </button>
          </RelabelMenu>
        </span>
        {sentiment === null || relevance === null ? null : (
          <span className="flex items-center gap-2">
            <span>{SENTIMENT_NAMES[sentiment]}</span>
            <span aria-hidden="true">·</span>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`Explain ${String(relevance)}/100 relevance`}
                  className="flex h-8 items-center gap-2 rounded-md px-1 font-mono text-xs data-[state=open]:bg-fill"
                >
                  {relevance}/100 relevance
                  <Icon name="question" className="size-3" />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-(--width-popover) rounded-lg text-sm">
                <p>
                  AI estimate of how closely this post relates to your project.
                  100 is the closest match; it is not urgency.
                </p>
                <PopoverPrimitive.Close asChild>
                  <Button variant="ghost" className="mt-3 h-8">
                    Got it
                  </Button>
                </PopoverPrimitive.Close>
              </PopoverContent>
            </Popover>
          </span>
        )}
      </div>

      <section className="mt-6 rounded-md bg-(--evidence) p-4 dark:border">
        <h3 className="mb-2 text-xs leading-[1.4] font-medium text-muted-foreground">
          Original post
        </h3>
        <p className="text-lg leading-[1.6]">
          {highlightParts(mention.text, mention.matchedKeywords).map(
            (part, index) =>
              part.match ? (
                <mark key={index} className="match-highlight">
                  {part.text}
                </mark>
              ) : (
                part.text
              ),
          )}
        </p>
      </section>

      {summary === null ? null : (
        <section className="mt-6">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs leading-[1.4] font-medium text-muted-foreground">
            <span className="rounded-sm bg-fill px-1 py-px text-ink">AI</span>
            Summary
          </h3>
          <p className="text-base leading-[1.6]">{summary}</p>
        </section>
      )}

      <div className="mt-6 flex flex-wrap justify-between gap-2">
        <Button
          asChild
          variant="ghost"
          className="h-8 text-muted-foreground max-sm:h-11"
        >
          <a href={mention.url} target="_blank" rel="noreferrer noopener">
            Open post
            <Icon name="arrow-square-out" className="size-3" />
          </a>
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onToggleDismissed}
            className="h-8 max-sm:h-11"
          >
            <Icon name="x" className="size-3" />
            {mention.state === 'dismissed' ? 'Reopen mention' : 'Dismiss'}
          </Button>
          <Button
            type="button"
            data-primary-action
            onClick={onToggleHandled}
            className={cn(
              'h-8 max-sm:h-11',
              mention.state === 'handled' && 'bg-fill text-ink hover:bg-hover',
            )}
          >
            <Icon name="check" className="size-3" />
            {mention.state === 'handled' ? 'Reopen mention' : 'Mark handled'}
          </Button>
        </div>
      </div>

      <dl className="mt-8 grid grid-cols-2 gap-6 border-t pt-6">
        <div id="copies">
          <dt className="text-xs leading-[1.4] text-muted-foreground">
            Matching copies
          </dt>
          <dd className="mt-2 font-mono text-xl leading-normal">
            {copies.length}
            <small className="ml-1 font-sans text-xs text-muted-foreground">
              elsewhere
            </small>
            {copies.length === 0 ? (
              <p className="mt-2 font-sans text-xs text-muted-foreground">
                No copies on other sources
              </p>
            ) : (
              <ul className="mt-2 grid gap-1 font-sans text-xs text-muted-foreground">
                {copies.map((copy, index) => (
                  <li key={index}>
                    {SOURCE_NAMES[copy.sourceType]}
                    {copy.author === null ? null : ` · ${copy.author}`}
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs leading-[1.4] text-muted-foreground">
            Why it matched
          </dt>
          <dd className="mt-1.5 flex flex-wrap gap-1.5">
            {mention.matchedKeywords.length === 0 ? (
              <span className="text-xs text-muted-foreground">
                Not recorded for this mention
              </span>
            ) : (
              mention.matchedKeywords.map((keyword) => (
                <span key={keyword} className="match-highlight px-1.5 py-0.5">
                  {keyword}
                </span>
              ))
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
