'use client';

import { useSyncExternalStore } from 'react';

import { REDUCED_MOTION_QUERY } from '../lib/constants.ts';

function subscribe(onChange: () => void) {
  const query = matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

export function useReducedMotion() {
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
}
