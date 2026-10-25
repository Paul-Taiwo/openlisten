'use client';

import { useContext } from 'react';

import type { ShowToast } from '../../lib/types.ts';
import { ToastContext } from './ToastContext.ts';

export function useToast(): ShowToast {
  const api = useContext(ToastContext);
  if (api === null) throw new Error('useToast needs a ToastProvider');

  return api.show;
}
