import type { ResetMail } from '@openlisten/core';

import type { EmailOptions, SmtpConfig } from '../types.ts';
import { accountEmail } from './accountEmail.ts';
import { sendEmail } from './sendEmail.ts';

export async function sendResetEmail(
  smtp: SmtpConfig,
  mail: Pick<ResetMail, 'link' | 'expiresAt'>,
  options: EmailOptions,
): Promise<void> {
  await sendEmail(
    smtp,
    {
      subject: 'Reset your Openlisten password',
      ...accountEmail({
        preheader: 'Choose a new password for your account.',
        heading: 'Reset your password',
        body: 'Someone asked to reset the password for your Openlisten account. Choose a new one to get back in.',
        action: { label: 'Choose a new password', url: mail.link },
        note: `This link works once, until ${mail.expiresAt.toUTCString()}. If you didn’t ask for this, ignore this email and your password stays the same.`,
      }),
    },
    options,
  );
}
