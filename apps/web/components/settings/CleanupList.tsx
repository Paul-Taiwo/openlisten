import type { CleanupCursor, CleanupView } from '@openlisten/core';
import Link from 'next/link';

import { OAUTH_PROVIDER_NAMES } from '../../lib/constants.ts';

function guidance(item: CleanupView): string {
  if (item.provider !== 'linear' && item.target === null)
    return `Openlisten can’t tell whether a ${OAUTH_PROVIDER_NAMES[item.provider]} webhook exists for this. Check the integrations of the channel you were connecting. If a webhook was added then and no destination uses it, delete it.`;
  if (item.provider === 'slack')
    return 'Remove the webhook in Slack to finish cleanup.';
  if (item.provider === 'linear')
    return 'Openlisten didn’t revoke access in Linear. Review the app’s access in Linear before revoking it. Other destinations may depend on it.';
  if (item.state === 'pending')
    return 'Deleting the Discord webhook Openlisten created is queued.';
  if (item.state === 'running')
    return 'Deleting the Discord webhook Openlisten created.';
  if (item.state === 'uncertain')
    return 'Openlisten couldn’t confirm the Discord webhook was deleted. Check the channel in Discord and delete it if it’s still there.';
  return item.reason === 'provider-refused'
    ? 'Discord refused the deletion. Delete the webhook in Discord yourself.'
    : 'Openlisten couldn’t delete this Discord webhook. Delete it in Discord yourself.';
}

function identity(item: CleanupView): string {
  const recorded = `${item.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  return item.target === null
    ? `${OAUTH_PROVIDER_NAMES[item.provider]} · recorded ${recorded} · reference ${item.id.slice(0, 8)}`
    : `${OAUTH_PROVIDER_NAMES[item.provider]} · ${item.target} · recorded ${recorded}`;
}

export function CleanupList({
  items,
  next,
  olderUrl,
}: {
  items: CleanupView[];
  next: CleanupCursor | null;
  olderUrl: (cursor: CleanupCursor) => string;
}) {
  if (items.length === 0) return null;
  return (
    <section className="mt-8">
      <h2 className="settings-heading">Cleanup</h2>
      <p className="text-muted-foreground">
        What’s left after disconnecting a destination.
      </p>
      <ul className="mt-2">
        {items.map((item) => (
          <li key={item.id} className="setting-row">
            <div className="min-w-0">
              <p className="font-medium break-words">{identity(item)}</p>
              <p className="setting-detail">{guidance(item)}</p>
              {item.configurationUrl === null ? null : (
                <a
                  href={item.configurationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="mt-1 inline-block text-xs font-medium text-brand underline underline-offset-2"
                >
                  Open Slack configuration
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
      {next === null ? null : (
        <Link
          href={olderUrl(next)}
          className="mt-3 inline-block font-medium text-brand underline underline-offset-2"
        >
          Older cleanup
        </Link>
      )}
    </section>
  );
}
