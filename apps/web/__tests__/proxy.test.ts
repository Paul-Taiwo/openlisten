import { describe, expect, it } from 'vitest';

import { config } from '../proxy.ts';

const [matcher = ''] = config.matcher;
const guarded = (path: string) => new RegExp(`^${matcher}$`).test(path);

describe('sign-in proxy', () => {
  it('serves the favicon to signed-out visitors', () => {
    expect(guarded('/icon.svg')).toBe(false);
  });

  it('serves brand images, such as the email logo, to signed-out readers', () => {
    expect(guarded('/brand/email-logo.png')).toBe(false);
  });

  it('still guards app pages', () => {
    expect(guarded('/feed')).toBe(true);
  });
});
