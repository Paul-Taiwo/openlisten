'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { selectProject } from '../../lib/projects/selectProject.ts';
import { sectionRoot } from '../../lib/shell/sectionRoot.ts';

export function useSwitchProject(currentId: string, onSwitched?: () => void) {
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
        if (!(await selectProject(id).catch(() => false))) {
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
