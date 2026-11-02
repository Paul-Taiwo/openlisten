'use client';

import { Toast } from 'radix-ui';
import { useCallback, useMemo, useState, type ReactNode } from 'react';

import {
  TOAST_FADE_MS,
  TOAST_TONES,
  TOAST_WARNING_MS,
} from '../../lib/constants.ts';
import type { ShowToast, ToastApi, ToastMessage } from '../../lib/types.ts';
import { Icon } from '../Icon.tsx';
import { ToastContext } from './ToastContext.ts';

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const show = useCallback<ShowToast>((message, tone, options = {}) => {
    const identity = options.key ?? message;
    setToasts((current) => [
      ...current.filter((toast) => toast.identity !== identity),
      { id: crypto.randomUUID(), identity, message, tone, ...options },
    ]);
  }, []);
  const dismiss = useCallback((key: string) => {
    setToasts((current) => current.filter((toast) => toast.identity !== key));
  }, []);
  const api = useMemo<ToastApi>(() => ({ show, dismiss }), [show, dismiss]);
  return (
    <ToastContext value={api}>
      {children}
      <Toast.Provider label="Notification">
        {toasts.map((toast) => (
          <Toast.Root
            key={toast.id}
            type={TOAST_TONES[toast.tone].urgent ? 'foreground' : 'background'}
            duration={
              toast.durationMs ??
              (toast.tone === 'error'
                ? Number.POSITIVE_INFINITY
                : toast.tone === 'warning'
                  ? TOAST_WARNING_MS
                  : TOAST_FADE_MS)
            }
            onOpenChange={(open) => {
              if (open) return;
              setToasts((current) =>
                current.filter((item) => item.id !== toast.id),
              );
              toast.onClose?.();
            }}
            className="flex items-center gap-4 rounded-lg bg-paper px-4 py-3 text-sm shadow-sm dark:border"
          >
            <Icon
              name={TOAST_TONES[toast.tone].icon}
              className={`size-4 shrink-0 ${TOAST_TONES[toast.tone].className}`}
            />
            <Toast.Description className="min-w-0 grow break-words">
              {toast.message}
            </Toast.Description>
            {toast.action === undefined ? null : (
              <Toast.Action altText={toast.action.label} asChild>
                <button
                  type="button"
                  onClick={toast.action.onClick}
                  className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-brand hover:bg-hover max-sm:min-h-11"
                >
                  {toast.action.label}
                </button>
              </Toast.Action>
            )}
            <Toast.Close
              aria-label="Dismiss notification"
              className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-hover max-sm:size-11"
            >
              <Icon name="x" className="size-3" />
            </Toast.Close>
          </Toast.Root>
        ))}
        <Toast.Viewport className="fixed right-6 bottom-6 z-(--layer-toast) grid w-(--width-toast) gap-2 outline-none max-sm:inset-x-4 max-sm:bottom-[calc(var(--mobile-nav-height)+var(--space-4))] max-sm:w-auto" />
      </Toast.Provider>
    </ToastContext>
  );
}
