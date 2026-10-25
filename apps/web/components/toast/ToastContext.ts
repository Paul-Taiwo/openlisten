'use client';

import { createContext } from 'react';

import type { ToastApi } from '../../lib/types.ts';

export const ToastContext = createContext<ToastApi | null>(null);
