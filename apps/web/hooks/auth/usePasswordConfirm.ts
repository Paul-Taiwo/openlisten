'use client';

import { useRef, useState, useTransition } from 'react';

import type {
  PasswordConfirm,
  PasswordConfirmRequest,
} from '../../lib/types.ts';

export function usePasswordConfirm(): PasswordConfirm {
  const [request, setRequest] = useState<PasswordConfirmRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState(false);
  const [pending, startTransition] = useTransition();
  const returnFocus = useRef<HTMLElement | null>(null);

  const ask = (next: PasswordConfirmRequest) => {
    setRequest(next);
    setPassword('');
    setWrong(false);
    setOpen(true);
  };

  return {
    run: async (next) => {
      const { activeElement } = document;
      returnFocus.current =
        activeElement instanceof HTMLElement ? activeElement : null;
      if (next.askFirst) {
        ask(next);
        return;
      }
      if ((await next.attempt(null)) === 'password') ask(next);
    },
    dialog: {
      open,
      reason: request?.reason ?? '',
      action: request?.action ?? '',
      password,
      wrong,
      pending,
      setPassword: (value) => {
        setPassword(value);
        setWrong(false);
      },
      submit: () => {
        if (request === null || pending) return;
        startTransition(async () => {
          if ((await request.attempt(password)) === 'password') {
            setWrong(true);
            return;
          }
          setOpen(false);
          setPassword('');
        });
      },
      restoreFocus: () => {
        returnFocus.current?.focus();
        returnFocus.current = null;
      },
      cancel: () => {
        setOpen(false);
        setPassword('');
        setWrong(false);
      },
    },
  };
}
