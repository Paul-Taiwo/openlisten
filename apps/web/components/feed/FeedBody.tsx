'use client';

import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useId, useRef, useState } from 'react';

import { useIsMobile } from '../../hooks/useIsMobile.ts';
import { feedSections } from '../../lib/feed/feedSections.ts';
import { visibleMentions } from '../../lib/feed/visibleMentions.ts';
import { typingTarget } from '../../lib/feed/typingTarget.ts';
import type { FeedMention, FeedParams, LabelOption } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';
import { Dialog, DialogPortal, DialogTitle } from '../ui/dialog.tsx';
import { FeedEmpty } from './FeedEmpty.tsx';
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
  collapsed,
  onToggleGroup,
  focusOnMount,
  onFocused,
}: {
  projectId: string;
  initial: FeedMention[];
  focusId: string | null;
  missingMention: boolean;
  params: FeedParams;
  labelOptions: LabelOption[];
  grouped: boolean;
  collapsed: ReadonlySet<string>;
  onToggleGroup: (key: string) => void;
  focusOnMount: boolean;
  onFocused: () => void;
}) {
  const feed = useFeed(projectId, initial, params.status, focusId, (list) =>
    visibleMentions(list, grouped, collapsed),
  );
  const { update } = useFeedParams();
  const [relabelOpen, setRelabelOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobile = useIsMobile();
  const listRef = useRef<HTMLDivElement>(null);
  const focusTarget = useRef<'row' | 'action' | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const groupId = useId();

  const selected = feed.mentions.find(
    (mention) => mention.id === feed.selectedId,
  );

  const sections = feedSections(feed.mentions, grouped);
  const ordered = visibleMentions(feed.mentions, grouped, collapsed);

  const hiddenSelection =
    selected !== undefined &&
    ordered.length > 0 &&
    !ordered.some((mention) => mention.id === selected.id);

  useEffect(() => {
    if (!hiddenSelection) return;
    const all = sections.flatMap((section) => section.items);
    const position = all.findIndex((mention) => mention.id === feed.selectedId);
    const visible = ordered.filter((mention) => mention.id !== feed.pendingId);
    const next =
      visible.find((mention) => all.indexOf(mention) > position) ??
      visible.at(-1);
    if (next === undefined) return;
    if (document.activeElement?.closest('[data-group-toggle]') === null)
      focusTarget.current = 'row';
    feed.select(next.id);
  });

  function focusRow(id: string | null) {
    const list = listRef.current;
    if (id === null || list === null) return;
    const row = list.querySelector<HTMLButtonElement>(
      `[data-mention-id="${id}"]`,
    );
    if (row !== null) row.focus();
  }
  useEffect(() => {
    if (!focusOnMount) return;
    focusRow(feed.selectedId);
    onFocused();
  });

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
      if (event.key === 'x') {
        event.preventDefault();
        focusTarget.current = mobileOpen ? 'action' : 'row';
        void feed.toggleDismissed(selectedId);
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
        onToggleDismissed={() => {
          focusTarget.current = mobileOpen ? 'action' : 'row';
          void feed.toggleDismissed(selected.id);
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
      {feed.mentions.length === 0 ? (
        <FeedEmpty
          params={params}
          handledAll={initial.length > 0}
          onClear={() => {
            update({
              q: null,
              label: null,
              source: null,
              min: '0',
              status: null,
              mention: null,
            });
          }}
          onShowAll={() => {
            update({ status: 'all', min: '0' });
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
                  <h3 className="border-b bg-fill text-xs font-medium">
                    <button
                      type="button"
                      data-group-toggle
                      aria-expanded={!collapsed.has(section.key)}
                      aria-controls={`${groupId}-${section.key}`}
                      onClick={() => {
                        onToggleGroup(section.key);
                      }}
                      className="flex w-full items-center gap-2 px-4 py-[9px] text-left outline-offset-[-2px] hover:bg-hover"
                    >
                      <Icon
                        name={
                          collapsed.has(section.key)
                            ? 'caret-right'
                            : 'caret-down'
                        }
                        className="size-3 text-muted-foreground"
                      />
                      <span className="grow">{section.title}</span>
                      <span className="font-mono">{section.items.length}</span>
                    </button>
                  </h3>
                )}
                <div
                  id={`${groupId}-${section.key}`}
                  hidden={collapsed.has(section.key)}
                >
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
                      onToggleDismissed={() => {
                        feed.select(mention.id);
                        void feed.toggleDismissed(mention.id);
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
                </div>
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
    </div>
  );
}
