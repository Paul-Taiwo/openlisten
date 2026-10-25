import Link from 'next/link';

import {
  CONNECT_CARD_LEADS,
  OAUTH_PROVIDER_NAMES,
  WEBHOOK_CARD_LEAD,
} from '../../lib/constants.ts';
import { adminUrl } from '../../lib/admin/adminUrl.ts';
import { settingsUrl } from '../../lib/settings/settingsUrl.ts';
import type { ConnectCard } from '../../lib/types.ts';
import { Button } from '../ui/button.tsx';
import { ConnectButton } from './ConnectButton.tsx';

function note(card: ConnectCard, superAdmin: boolean): string | null {
  const name = OAUTH_PROVIDER_NAMES[card.provider];
  if (card.availability === 'needs-https')
    return 'Connect needs an HTTPS address for this server. You can set up this destination manually.';
  if (card.availability === 'app-missing')
    return superAdmin
      ? `Set up your ${name} app before people can connect.`
      : `Ask whoever runs this server to set up the ${name} app, or add it manually.`;
  if (card.availability === 'app-attention')
    return superAdmin
      ? `The server’s ${name} app needs attention. People can’t connect right now.`
      : `Connect isn’t available right now. Ask whoever runs this server to check the ${name} app, or add it manually.`;
  return null;
}

export function DestinationCards({
  projectId,
  cards,
  superAdmin,
}: {
  projectId: string;
  cards: ConnectCard[];
  superAdmin: boolean;
}) {
  const manualUrl = (kind: string) =>
    `${settingsUrl(projectId, 'route')}&kind=${kind}`;
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      {cards.map((card) => {
        const name = OAUTH_PROVIDER_NAMES[card.provider];
        const hint = note(card, superAdmin);
        const appLink =
          superAdmin &&
          (card.availability === 'app-missing' ||
            card.availability === 'app-attention');
        const manualPrimary = card.availability !== 'ready' && !appLink;
        return (
          <section
            key={card.provider}
            className="grid content-start gap-2.5 rounded-md border bg-paper p-4"
          >
            <h3 className="font-semibold">{name}</h3>
            <p className="text-muted-foreground">
              {CONNECT_CARD_LEADS[card.provider]}
            </p>
            {hint === null ? null : (
              <p className="text-muted-foreground">{hint}</p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {card.availability === 'ready' ? (
                <ConnectButton projectId={projectId} provider={card.provider} />
              ) : null}
              {appLink ? (
                <Button asChild className="h-8 max-sm:h-11">
                  <Link href={adminUrl('connected-apps')}>
                    {card.availability === 'app-missing'
                      ? `Set up ${name} app`
                      : `Review ${name} app`}
                  </Link>
                </Button>
              ) : null}
              {manualPrimary ? (
                <Button asChild className="h-8 max-sm:h-11">
                  <Link href={manualUrl(card.provider)}>Set up manually</Link>
                </Button>
              ) : (
                <Link
                  href={manualUrl(card.provider)}
                  className="font-medium text-brand underline underline-offset-2"
                >
                  Set up manually
                </Link>
              )}
            </div>
          </section>
        );
      })}
      <section className="grid content-start gap-2.5 rounded-md border bg-paper p-4">
        <h3 className="font-semibold">Webhook</h3>
        <p className="text-muted-foreground">{WEBHOOK_CARD_LEAD}</p>
        <div>
          <Button asChild className="h-8 max-sm:h-11">
            <Link href={manualUrl('webhook')}>Set up webhook</Link>
          </Button>
        </div>
      </section>
    </div>
  );
}
