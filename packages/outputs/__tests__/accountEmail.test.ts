import { describe, expect, it } from 'vitest';

import { accountEmail } from '../src/email/accountEmail.ts';

const content = {
  preheader: 'Preview <b>',
  heading: 'Finish <script>',
  body: 'Body & more',
  action: {
    label: 'Choose your password',
    url: 'https://openlisten.example/verify#token=abc"><img src=x>',
  },
  note: 'Works once.',
};

describe('accountEmail', () => {
  it('escapes every field it places in the HTML', () => {
    const { html } = accountEmail(content);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('abc&quot;&gt;&lt;img src=x&gt;');
    expect(html).toContain('Finish &lt;script&gt;');
    expect(html).toContain('Body &amp; more');
  });

  it('loads the logo from the same server as the link', () => {
    expect(accountEmail(content).html).toContain(
      'src="https://openlisten.example/brand/email-logo.png"',
    );
  });

  it('keeps the full link and every line in the plain-text part', () => {
    const { text } = accountEmail(content);
    expect(text).toContain(content.action.url);
    expect(text).toContain(content.body);
    expect(text).toContain(content.note);
    expect(text).toContain('openlisten.example');
  });
});
