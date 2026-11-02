'use client';

import { useEffect, useRef, useState } from 'react';

import { setMentionStateAction } from '../../lib/feed/actions/setMentionStateAction.ts';
import {
  FEED_FAILURE_TOAST,
  FEED_UNDO_TOAST,
  STATE_DONE,
  UNDO_MS,
} from '../../lib/constants.ts';
import { relabelAction } from '../../lib/feed/actions/relabelAction.ts';
import { plural } from '../../lib/format/plural.ts';
import type {
  ActionResult,
  FeedMention,
  FeedParams,
  FeedRetry,
  LabelOption,
  MentionState,
} from '../../lib/types.ts';
import { useDismissToast } from '../toast/useDismissToast.ts';
import { useToast } from '../toast/useToast.ts';

const FAILED: ActionResult = { ok: false };

function attempt(action: Promise<ActionResult>): Promise<ActionResult> {
  return action.catch(() => FAILED);
}

export function useFeed(
  projectId: string,
  initial: FeedMention[],
  status: FeedParams['status'],
  preferredId: string | null,
  arrange: (list: FeedMention[]) => FeedMention[],
) {
  const [mentions, setMentions] = useState(initial);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const preferred = initial.find((mention) => mention.id === preferredId);
    if (preferred !== undefined) return preferred.id;
    return initial[0] === undefined ? null : initial[0].id;
  });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const toast = useToast();
  const dismiss = useDismissToast();
  const attempts = useRef(new Map<string, number>());
  const inflight = useRef(new Set<string>());
  const settleLater = useRef(new Set<string>());
  const undoToast = useRef(0);
  const previous = useRef(new Map<string, MentionState>());
  const latest = useRef({ retry, undo, settle });
  useEffect(() => {
    latest.current = { retry, undo, settle };
  });

  function begin(key: string): () => boolean {
    const next = (attempts.current.get(key) ?? 0) + 1;
    attempts.current.set(key, next);
    return () => attempts.current.get(key) === next;
  }

  function failureKey(failure: Pick<FeedRetry, 'kind' | 'id'>): string {
    const topic = failure.kind === 'relabel' ? 'label' : 'handled';
    return `${FEED_FAILURE_TOAST}:${topic}:${failure.id}`;
  }

  function setStateLocally(id: string, state: MentionState) {
    setMentions((list) =>
      list.map((item) => (item.id === id ? { ...item, state } : item)),
    );
  }

  function settle(id: string) {
    setPendingId((current) => (current === id ? null : current));
    if (status !== 'all') {
      setMentions((list) => list.filter((mention) => mention.id !== id));
    }
  }

  function fail(failure: FeedRetry) {
    toast(
      'The mention could not be updated. Your previous status is preserved.',
      'error',
      {
        key: failureKey(failure),
        action: {
          label: 'Retry',
          onClick: () => {
            latest.current.retry(failure);
          },
        },
      },
    );
  }

  function after(id: string): string | null {
    const order = arrange(mentions);
    const index = order.findIndex((mention) => mention.id === id);
    const rest = order.filter(
      (mention, position) => mention.id !== pendingId && position !== index,
    );
    const later = rest.find((mention) => order.indexOf(mention) > index);
    const earlier = rest.at(-1);
    if (later !== undefined) return later.id;
    return earlier === undefined ? null : earlier.id;
  }

  async function setState(id: string, state: MentionState) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return;
    dismiss(failureKey({ kind: 'handle', id }));
    dismiss(FEED_UNDO_TOAST);
    undoToast.current += 1;
    const toastToken = undoToast.current;
    if (pendingId !== null && pendingId !== id) {
      if (inflight.current.has(pendingId)) settleLater.current.add(pendingId);
      else settle(pendingId);
    }
    settleLater.current.delete(id);
    const current = begin(`handled:${id}`);
    inflight.current.add(id);
    setPendingId(id);
    if (selectedId === id) setSelectedId(after(id));
    previous.current.set(id, mention.state);
    setStateLocally(id, state);
    const result = await attempt(setMentionStateAction(projectId, id, state));
    if (!current()) return;
    inflight.current.delete(id);
    if (!result.ok) {
      settleLater.current.delete(id);
      setPendingId((pending) => (pending === id ? null : pending));
      setStateLocally(id, mention.state);
      setSelectedId(id);
      fail({ kind: 'handle', id, state });
      return;
    }
    if (settleLater.current.delete(id) || undoToast.current !== toastToken) {
      settle(id);
      return;
    }
    const copies = mention.copies.length;
    const message =
      state === 'open' || copies === 0
        ? STATE_DONE[state]
        : `${STATE_DONE[state]} Original and ${plural(copies, 'matching copy', 'matching copies')} updated.`;
    toast(message, 'success', {
      key: FEED_UNDO_TOAST,
      durationMs: UNDO_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          void latest.current.undo(id);
        },
      },
      onClose: () => {
        latest.current.settle(id);
      },
    });
  }

  function toggle(id: string, state: Exclude<MentionState, 'open'>) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return Promise.resolve();
    return setState(id, mention.state === state ? 'open' : state);
  }

  async function restore(id: string, state: MentionState) {
    undoToast.current += 1;
    const toastToken = undoToast.current;
    dismiss(FEED_UNDO_TOAST);
    dismiss(failureKey({ kind: 'undo', id }));
    settleLater.current.delete(id);
    const current = begin(`handled:${id}`);
    inflight.current.add(id);
    const result = await attempt(setMentionStateAction(projectId, id, state));
    if (!current()) return;
    inflight.current.delete(id);
    settleLater.current.delete(id);
    if (!result.ok) {
      fail({ kind: 'undo', id, state });
      return;
    }
    setPendingId((pending) => (pending === id ? null : pending));
    setStateLocally(id, state);
    if (undoToast.current === toastToken) setSelectedId(id);
    toast(STATE_DONE[state], 'success');
  }

  function undo(id: string) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return Promise.resolve();
    return restore(id, previous.current.get(id) ?? 'open');
  }

  async function relabel(id: string, option: LabelOption) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return;
    dismiss(failureKey({ kind: 'relabel', id }));
    const current = begin(`label:${id}`);
    setMentions((list) =>
      list.map((item) =>
        item.id === id
          ? { ...item, label: option.id, parentLabel: option.parent }
          : item,
      ),
    );
    const result = await attempt(relabelAction(projectId, id, option.id));
    if (!current()) return;
    if (!result.ok) {
      setMentions((list) =>
        list.map((item) =>
          item.id === id
            ? {
                ...item,
                label: mention.label,
                parentLabel: mention.parentLabel,
              }
            : item,
        ),
      );
      fail({ kind: 'relabel', id, option });
      return;
    }
    toast('Label corrected.', 'success');
  }

  function retry(failure: FeedRetry) {
    if (failure.kind === 'handle') void setState(failure.id, failure.state);
    if (failure.kind === 'undo') void restore(failure.id, failure.state);
    if (failure.kind === 'relabel') void relabel(failure.id, failure.option);
  }

  return {
    mentions,
    selectedId,
    select: setSelectedId,
    pendingId,
    toggleHandled: (id: string) => toggle(id, 'handled'),
    toggleDismissed: (id: string) => toggle(id, 'dismissed'),
    undo,
    relabel,
  };
}
