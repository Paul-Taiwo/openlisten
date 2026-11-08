import type { ResetMail } from '@openlisten/core';

import type { EmailOptions, SmtpConfig } from '../types.ts';
import { accountEmail } from './accountEmail.ts';
import { sendEmail } from './sendEmail.ts';

export async function sendVerifyEmail(
  smtp: SmtpConfig,
  mail: Pick<ResetMail, 'link' | 'expiresAt'>,
  options: EmailOptions,
): Promise<void> {
  await sendEmail(
    smtp,
    {
      subject: 'Finish creating your Openlisten account',
      ...accountEmail({
        preheader: 'Choose a password to confirm your email.',
        heading: 'Finish creating your account',
        body: 'This address was used to start an Openlisten account. Choose a password to confirm it’s yours and open your workspace.',
        action: { label: 'Choose your password', url: mail.link },
        note: `This link works once, until ${mail.expiresAt.toUTCString()}. If you didn’t ask for this, ignore this email and no account is created.`,
      }),
    },
    options,
  );
}
