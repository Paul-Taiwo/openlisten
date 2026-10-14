import type { Config } from '@openlisten/core';
import type { SmtpConfig } from '@openlisten/outputs';

export function smtpConfig(config: Config): SmtpConfig | null {
  if (
    config.SMTP_HOST === undefined ||
    config.BRIEF_FROM === undefined ||
    config.BRIEF_TO.length === 0
  ) {
    return null;
  }
  return {
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_SECURE,
    user: config.SMTP_USER,
    password: config.SMTP_PASSWORD,
    from: config.BRIEF_FROM,
    to: config.BRIEF_TO,
  };
}
