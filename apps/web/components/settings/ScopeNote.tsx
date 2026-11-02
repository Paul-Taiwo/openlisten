import type { ReactNode } from 'react';

import { Icon } from '../Icon.tsx';

export function ScopeNote({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} className="scope-note">
      <Icon name="shield-check" className="shrink-0 text-brand" />
      {children}
    </p>
  );
}
