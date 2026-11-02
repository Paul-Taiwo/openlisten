'use client';

import { useState, useSyncExternalStore } from 'react';

import { accountLinkToken } from '../../lib/accounts/accountLinkToken.ts';

export function useAccountLink() {
  const [store] = useState(() => {
    let token: string | null | undefined;
    return {
      snapshot: () => token,
      subscribe: (changed: () => void) => {
        if (token === undefined) {
          token = accountLinkToken(window.location.hash);
          if (window.location.hash !== '')
            window.history.replaceState(
              null,
              '',
              window.location.pathname + window.location.search,
            );
          changed();
        }
        return () => undefined;
      },
    };
  });
  const token = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    () => undefined,
  );
  return { loaded: token !== undefined, token: token ?? null };
}
