'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { sectionRoot } from '../../lib/shell/sectionRoot.ts';
import { selectWorkspace } from '../../lib/workspaces/selectWorkspace.ts';

export function useSwitchWorkspace(currentId: string, onSwitched?: () => void) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  return {
    pending,
    failed,
    switchTo: (id: string) => {
      if (pending || id === currentId) return;
      setFailed(false);
      startTransition(async () => {
        if (!(await selectWorkspace(id).catch(() => false))) {
          setFailed(true);
          return;
        }
        onSwitched?.();
        router.replace(sectionRoot(pathname));
        router.refresh();
      });
    },
  };
}
