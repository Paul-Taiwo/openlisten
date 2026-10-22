'use client';

import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';

import { useIsMobile } from '../../hooks/useIsMobile.ts';
import { UNCLASSIFIED_GROUP } from '../../lib/constants.ts';
import { labelName } from '../../lib/feed/labelName.ts';
import { typingTarget } from '../../lib/feed/typingTarget.ts';
import type { FeedMention, FeedParams, LabelOption } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { Dialog, DialogPortal, DialogTitle } from '../ui/dialog.tsx';
import { FeedEmpty } from './FeedEmpty.tsx';
import { FeedToast } from './FeedToast.tsx';
import { MentionDetail } from './MentionDetail.tsx';
import { MentionRow } from './MentionRow.tsx';
import { useFeed } from './useFeed.ts';
import { useFeedParams } from './useFeedParams.ts';

export function FeedBody({
  projectId,
  initial,
  focusId,
  missingMention,
  params,
  labelOptions,
  grouped,
}: {
  projectId: string;
  initial: FeedMention[];
  focusId: string | null;
  missingMention: boolean;
  params: FeedParams;
  labelOptions: LabelOption[];
  grouped: boolean;
}) {
  const feed = useFeed(projectId, initial, params.status, focusId);
  const { update } = useFeedParams();
  const [relabelOpen, setRelabelOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobile = useIsMobile();
  const listRef = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<'row' | 'action' | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const selected = feed.mentions.find(
    (mention) => mention.id === feed.selectedId,
  );

  const sections = grouped
    ? [
        ...new Set(
          feed.mentions.map(
            (mention) => mention.parentLabel ?? UNCLASSIFIED_GROUP,
          ),
        ),
      ].map((parent) => ({
        key: parent,
        title:
          parent === UNCLASSIFIED_GROUP ? 'Not classified' : labelName(parent),
        items: feed.mentions.filter(
          (mention) => (mention.parentLabel ?? UNCLASSIFIED_GROUP) === parent,
        ),
      }))
    : [{ key: 'all', title: undefined, items: feed.mentions }];
  const ordered = sections.flatMap((section) => section.items);

  function focusRow(id: string | null) {
    const list = listRef.current;
    if (id === null || list === null) return;
    const row = list.querySelector<HTMLButtonElement>(
      `[data-mention-id="${id}"]`,
    );
    if (row !== null) row.focus();
  }

  useEffect(() => {
    const target = focusTarget.current;
    if (target === null) return;
    focusTarget.current = null;
    if (feed.selectedId === null) {
      const body = bodyRef.current;
      if (body !== null) body.focus();
      return;
    }
    if (target === 'row') {
      focusRow(feed.selectedId);
      return;
    }
    const action = document.querySelector<HTMLButtonElement>(
      '[data-feed-shortcuts] [data-primary-action]',
    );
    if (action !== null) action.focus();
  }, [feed.selectedId]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (typingTarget(event.target)) return;
      const { selectedId } = feed;
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        const list = ordered.filter((mention) => mention.id !== feed.pendingId);
        const index = list.findIndex((mention) => mention.id === selectedId);
        const next =
          list[
            Math.min(
              list.length - 1,
              Math.max(0, index + (event.key === 'j' ? 1 : -1)),
            )
          ];
        if (next === undefined) return;
        focusTarget.current = 'row';
        feed.select(next.id);
        return;
      }
      if (selectedId === null) return;
      if (event.key === 'e') {
        event.preventDefault();
        focusTarget.current = mobileOpen ? 'action' : 'row';
        void feed.toggleHandled(selectedId);
      }
      if (event.key === 'l') {
        event.preventDefault();
        setRelabelOpen(true);
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [feed, ordered, mobileOpen]);

  function choose(id: string) {
    feed.select(id);
    if (mobile) setMobileOpen(true);
  }

  const detail =
    selected === undefined ? null : (
      <MentionDetail
        key={selected.id}
        mention={selected}
        labelOptions={labelOptions}
        relabelOpen={relabelOpen}
        onRelabelOpenChange={setRelabelOpen}
        onRelabel={(option) => {
          setRelabelOpen(false);
          void feed.relabel(selected.id, option);
        }}
        onRelabelEscape={() => {
          if (mobile) setMobileOpen(false);
        }}
        onRelabelClose={
          mobile
            ? undefined
            : () => {
                focusRow(feed.selectedId);
              }
        }
        onToggleHandled={() => {
          focusTarget.current = mobileOpen ? 'action' : 'row';
          void feed.toggleHandled(selected.id);
        }}
      />
    );

  return (
    <div
      ref={bodyRef}
      tabIndex={-1}
      className="flex min-h-0 grow flex-col outline-none"
    >
      {missingMention ? (
        <div
          role="status"
          className="border-t bg-paper px-6 py-3 text-muted-foreground max-sm:px-4"
        >
          That mention is no longer in this project.
        </div>
      ) : null}
      {feed.failure === null ? null : (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-t bg-paper px-6 py-3 max-sm:px-4"
        >
          <span>
            <strong className="block font-medium text-danger">
              The mention could not be updated
            </strong>
            <span className="text-xs text-muted-foreground">
              Your previous status is preserved. Retry the change.
            </span>
          </span>
          <Button
            variant="outline"
            className="h-8 max-sm:h-11"
            onClick={feed.retry}
          >
            Retry
          </Button>
        </div>
      )}
      {feed.mentions.length === 0 ? (
        <FeedEmpty
          params={params}
          handledAll={initial.length > 0}
          onClear={() => {
            update({
              q: null,
              label: null,
              source: null,
              min: null,
              status: null,
              mention: null,
            });
          }}
          onShowAll={() => {
            update({ status: 'all' });
          }}
        />
      ) : (
        <div className="grid min-h-0 grow border-t sm:grid-cols-[var(--tablet-list-width)_minmax(0,1fr)] wide:grid-cols-[var(--list-width)_minmax(0,1fr)]">
          <div
            ref={listRef}
            role="radiogroup"
            aria-label="Mentions"
            className="min-w-0 sm:border-r"
          >
            {sections.map((section) => (
              <section key={section.key} aria-label={section.title}>
                {section.title === undefined ? null : (
                  <h3 className="flex items-center justify-between border-b bg-fill px-4 py-[9px] text-xs font-medium">
                    {section.title}
                    <span className="font-mono">{section.items.length}</span>
                  </h3>
                )}
                {section.items.map((mention) => (
                  <MentionRow
                    key={mention.id}
                    mention={mention}
                    selected={mention.id === feed.selectedId}
                    pending={mention.id === feed.pendingId}
                    onSelect={() => {
                      choose(mention.id);
                    }}
                    onToggleHandled={() => {
                      feed.select(mention.id);
                      void feed.toggleHandled(mention.id);
                    }}
                    onUndo={() => {
                      void feed.undo(mention.id);
                    }}
                    onRelabel={() => {
                      feed.select(mention.id);
                      setRelabelOpen(true);
                    }}
                  />
                ))}
              </section>
            ))}
          </div>
          <div className="hidden min-w-0 bg-paper sm:block">
            <div className="sticky top-(--header-height) max-h-[calc(100dvh-var(--header-height))] overflow-y-auto">
              {mobile ? null : detail}
            </div>
          </div>
        </div>
      )}
      <Dialog
        open={mobile && mobileOpen && selected !== undefined}
        modal={false}
        onOpenChange={setMobileOpen}
      >
        <DialogPortal>
          <DialogPrimitive.Content
            aria-describedby={undefined}
            data-feed-shortcuts
            onInteractOutside={(event) => {
              event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusRow(feed.selectedId);
            }}
            className="fixed inset-0 z-50 overflow-y-auto bg-paper pb-[env(safe-area-inset-bottom)] outline-none sm:hidden"
          >
            <DialogTitle className="sr-only">Mention details</DialogTitle>
            <div className="px-4 pt-4">
              <DialogPrimitive.Close asChild>
                <Button
                  variant="ghost"
                  className="h-11 px-0 text-muted-foreground hover:bg-transparent"
                >
                  <Icon name="caret-left" />
                  Back to mentions
                </Button>
              </DialogPrimitive.Close>
            </div>
            {detail}
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
      <FeedToast
        notice={feed.notice}
        onUndo={(id) => {
          void feed.undo(id);
        }}
        onClose={feed.closeNotice}
      />
    </div>
  );
}
