'use client';

import { useContext } from 'react';

import type { ToastApi } from '../../lib/types.ts';
import { ToastContext } from './ToastContext.ts';

export function useDismissToast(): ToastApi['dismiss'] {
  const api = useContext(ToastContext);
  if (api === null) throw new Error('useDismissToast needs a ToastProvider');
  return api.dismiss;
}
