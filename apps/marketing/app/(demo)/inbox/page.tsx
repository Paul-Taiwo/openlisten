'use client';

import dynamic from 'next/dynamic';

const InboxDemo = dynamic(
  () =>
    import('../../../components/inbox/InboxDemo.tsx').then(
      (module) => module.InboxDemo,
    ),
  { ssr: false },
);

export default function InboxPage() {
  return <InboxDemo />;
}
