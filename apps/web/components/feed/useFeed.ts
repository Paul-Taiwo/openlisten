'use client';

import { useState } from 'react';

import { markHandledAction } from '../../lib/feed/actions/markHandledAction.ts';
import { relabelAction } from '../../lib/feed/actions/relabelAction.ts';
import { plural } from '../../lib/format/plural.ts';
import type {
  ActionResult,
  FeedMention,
  FeedNotice,
  FeedParams,
  FeedRetry,
  LabelOption,
} from '../../lib/types.ts';

const FAILED: ActionResult = { ok: false };

function attempt(action: Promise<ActionResult>): Promise<ActionResult> {
  return action.catch(() => FAILED);
}

export function useFeed(
  projectId: string,
  initial: FeedMention[],
  status: FeedParams['status'],
  preferredId: string | null,
) {
  const [mentions, setMentions] = useState(initial);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const preferred = initial.find((mention) => mention.id === preferredId);
    if (preferred !== undefined) return preferred.id;
    return initial[0] === undefined ? null : initial[0].id;
  });
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<FeedNotice | null>(null);
  const [failure, setFailure] = useState<FeedRetry | null>(null);

  function setHandledLocally(id: string, handled: boolean) {
    setMentions((list) =>
      list.map((item) => (item.id === id ? { ...item, handled } : item)),
    );
  }

  function settle(id: string) {
    setPendingId((current) => (current === id ? null : current));
    if (status !== 'all') {
      setMentions((list) => list.filter((mention) => mention.id !== id));
    }
  }

  function show(next: FeedNotice | null) {
    setNotice(next);
    if (notice === null) return;
    if (!notice.undo) return;
    const nextMention = next === null ? null : next.mentionId;
    if (nextMention === notice.mentionId) return;
    settle(notice.mentionId);
  }

  function after(id: string): string | null {
    const index = mentions.findIndex((mention) => mention.id === id);
    const rest = mentions.filter(
      (mention, position) => mention.id !== pendingId && position !== index,
    );
    const later = rest.find((mention) => mentions.indexOf(mention) > index);
    const earlier = rest.at(-1);
    if (later !== undefined) return later.id;
    return earlier === undefined ? null : earlier.id;
  }

  async function toggleHandled(id: string) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return;
    if (pendingId !== null && pendingId !== id) settle(pendingId);
    const handled = !mention.handled;
    setFailure(null);
    setPendingId(id);
    if (selectedId === id) setSelectedId(after(id));
    setHandledLocally(id, handled);
    const result = await attempt(markHandledAction(projectId, id, handled));
    if (!result.ok) {
      setPendingId(null);
      setHandledLocally(id, mention.handled);
      setSelectedId(id);
      setFailure({ kind: 'handle', id });
      return;
    }
    const copies = mention.copies.length;
    let message = 'Mention reopened.';
    if (handled) {
      message =
        copies === 0
          ? 'Marked handled.'
          : `Marked handled. Original and ${plural(copies, 'matching copy', 'matching copies')} updated.`;
    }
    setNotice({
      key: `${id}-${String(handled)}`,
      mentionId: id,
      message,
      undo: true,
    });
  }

  async function undo(id: string) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return;
    const handled = !mention.handled;
    setNotice(null);
    const result = await attempt(markHandledAction(projectId, id, handled));
    if (!result.ok) {
      setFailure({ kind: 'undo', id });
      return;
    }
    setPendingId(null);
    setHandledLocally(id, handled);
    setSelectedId(id);
    setFailure(null);
    setNotice({
      key: `${id}-undo`,
      mentionId: id,
      message: handled ? 'Marked handled.' : 'Mention reopened.',
      undo: false,
    });
  }

  async function relabel(id: string, option: LabelOption) {
    const mention = mentions.find((item) => item.id === id);
    if (mention === undefined) return;
    setFailure(null);
    setMentions((list) =>
      list.map((item) =>
        item.id === id
          ? { ...item, label: option.id, parentLabel: option.parent }
          : item,
      ),
    );
    const result = await attempt(relabelAction(projectId, id, option.id));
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
      setFailure({ kind: 'relabel', id, option });
      return;
    }
    show({
      key: `${id}-${option.id}`,
      mentionId: id,
      message: 'Label corrected.',
      undo: false,
    });
  }

  function retry() {
    if (failure === null) return;
    if (failure.kind === 'handle') void toggleHandled(failure.id);
    if (failure.kind === 'undo') void undo(failure.id);
    if (failure.kind === 'relabel') void relabel(failure.id, failure.option);
  }

  function closeNotice() {
    show(null);
  }

  return {
    mentions,
    selectedId,
    select: setSelectedId,
    pendingId,
    notice,
    closeNotice,
    failure,
    retry,
    toggleHandled,
    undo,
    relabel,
  };
}
