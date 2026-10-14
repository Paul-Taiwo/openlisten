'use client';

import { Toast } from 'radix-ui';

import { UNDO_MS } from '../../lib/constants.ts';
import type { FeedNotice } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';

export function FeedToast({
  notice,
  onUndo,
  onClose,
}: {
  notice: FeedNotice | null;
  onUndo: (mentionId: string) => void;
  onClose: () => void;
}) {
  return (
    <Toast.Provider duration={UNDO_MS} label="Notification">
      {notice === null ? null : (
        <Toast.Root
          key={notice.key}
          open
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
          className="flex items-center gap-4 rounded-lg bg-paper px-4 py-3 text-sm shadow-sm dark:border"
        >
          <Toast.Description className="grow">
            {notice.message}
          </Toast.Description>
          {notice.undo ? (
            <button
              type="button"
              onClick={() => {
                onUndo(notice.mentionId);
              }}
              className="rounded-md px-2 py-1 text-xs font-medium text-brand hover:bg-hover max-sm:min-h-11"
            >
              Undo
            </button>
          ) : null}
          <Toast.Close
            aria-label="Dismiss notification"
            className="grid size-6 place-items-center rounded-md hover:bg-hover max-sm:size-11"
          >
            <Icon name="x" className="size-3" />
          </Toast.Close>
        </Toast.Root>
      )}
      <Toast.Viewport className="fixed right-6 bottom-6 z-(--layer-toast) w-(--width-toast) outline-none max-sm:inset-x-4 max-sm:bottom-[calc(var(--mobile-nav-height)+var(--space-4))] max-sm:w-auto" />
    </Toast.Provider>
  );
}
