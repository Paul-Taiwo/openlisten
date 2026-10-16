import { describe, expect, it } from 'vitest';

import { acknowledgesProposal } from '../lib/instance/acknowledgesProposal.ts';
import { confirmationText } from '../lib/instance/confirmationText.ts';
import { fieldError } from '../lib/instance/fieldError.ts';
import { networkApprovalReducer } from '../lib/instance/networkApprovalReducer.ts';
import { networkProblem } from '../lib/instance/networkProblem.ts';
import { networkProposal } from '../lib/instance/networkProposal.ts';
import { networkRisks } from '../lib/instance/networkRisks.ts';
import { rangeSize } from '../lib/instance/rangeSize.ts';
import { removalFocus } from '../lib/instance/removalFocus.ts';
import { smtpTlsRequired } from '../lib/instance/smtpTlsRequired.ts';
import type {
  NetworkApprovalState,
  NetworkExceptionRow,
  NetworkForm,
  NetworkOutcome,
  NetworkProposal,
} from '../lib/types.ts';

const WORKSPACE = '00000000-0000-4000-8000-000000000001';
const SMTP_PORTS = [25, 465, 587];
const form: NetworkForm = {
  workspaceId: WORKSPACE,
  revision: 3,
  label: 'Internal feeds',
  scheme: 'http',
  host: 'Feeds.Ledgerly.Internal',
  port: '8443',
  address: '10.20.0.1',
  cidr: '10.20.0.0/24',
  smtpTls: '',
};
const proposal: NetworkProposal = {
  workspaceId: WORKSPACE,
  revision: 3,
  label: 'Internal feeds',
  scheme: 'http',
  host: 'feeds.ledgerly.internal',
  port: 8443,
  address: '10.20.0.1',
  cidr: '10.20.0.0/24',
  smtpTls: null,
};
const idle: NetworkApprovalState = {
  outcome: null,
  confirmation: null,
  pending: false,
};
const confirmation = {
  proposal,
  risks: networkRisks(proposal),
  addresses: '256',
};

describe('networkProposal', () => {
  it('canonicalizes the form into the proposal the server compares', () => {
    expect(networkProposal(form)).toEqual({ proposal });
  });

  it('names the form fields the core rules reject, mapping scope to workspace', () => {
    const result = networkProposal({
      ...form,
      workspaceId: 'not-a-uuid',
      host: 'feeds/admin',
      port: '',
    });
    expect('keys' in result ? [...result.keys].sort() : []).toEqual([
      'host',
      'port',
      'workspaceId',
    ]);
  });
});

describe('networkRisks', () => {
  it.each([
    [{ cidr: null, scheme: 'https' }, []],
    [{ cidr: '10.20.0.0/24', scheme: 'https' }, ['range']],
    [{ cidr: null, scheme: 'http' }, ['cleartext']],
    [{ cidr: '10.20.0.0/24', scheme: 'http' }, ['range', 'cleartext']],
  ] as const)('derives %o as %o', (change, risks) => {
    expect(networkRisks({ ...proposal, ...change })).toEqual(risks);
  });
});

describe('acknowledgesProposal', () => {
  const risks = networkRisks(proposal);

  it('accepts only the exact proposal and every risk it carries', () => {
    expect(acknowledgesProposal({ proposal, risks }, proposal, risks)).toBe(
      true,
    );
    expect(acknowledgesProposal(null, proposal, risks)).toBe(false);
    expect(
      acknowledgesProposal({ proposal, risks: ['range'] }, proposal, risks),
    ).toBe(false);
  });

  it.each([
    ['workspace', { workspaceId: '00000000-0000-4000-8000-000000000002' }],
    ['revision', { revision: 4 }],
    ['label', { label: 'Feeds' }],
    ['host', { host: 'other.ledgerly.internal' }],
    ['port', { port: 8444 }],
    ['address', { address: '10.20.0.2' }],
    ['range', { cidr: '10.20.0.0/23' }],
    ['email encryption', { smtpTls: 'starttls' as const }],
  ])('rejects an acknowledgement after the %s changed', (name, change) => {
    expect(
      acknowledgesProposal(
        { proposal, risks },
        { ...proposal, ...change },
        risks,
      ),
    ).toBe(false);
  });
});

describe('rangeSize', () => {
  it('counts IPv4 and IPv6 ranges exactly', () => {
    expect(rangeSize('10.20.0.0/24')).toBe('256');
    expect(rangeSize('10.0.0.0/8')).toBe('16,777,216');
    expect(rangeSize('fd00::/64')).toBe('18,446,744,073,709,551,616');
    expect(rangeSize('fd00::/8')).toBe(
      '1,329,227,995,784,915,872,903,807,060,280,344,576',
    );
  });
});

describe('smtpTlsRequired', () => {
  it('asks for the encryption only for email on a non-standard port', () => {
    expect(smtpTlsRequired('smtp', '2525', SMTP_PORTS)).toBe(true);
    expect(smtpTlsRequired('smtp', '587', SMTP_PORTS)).toBe(false);
    expect(smtpTlsRequired('https', '2525', SMTP_PORTS)).toBe(false);
    expect(smtpTlsRequired('smtp', '', SMTP_PORTS)).toBe(false);
  });
});

describe('networkApprovalReducer', () => {
  const confirmed = networkApprovalReducer(
    networkApprovalReducer(idle, { type: 'submit' }),
    { type: 'result', outcome: { status: 'confirm', ...confirmation } },
  );

  it('keeps the frozen proposal through a password refusal', () => {
    expect(
      networkApprovalReducer(confirmed, {
        type: 'result',
        outcome: { status: 'password' },
      }),
    ).toEqual({
      outcome: { status: 'password' },
      confirmation,
      pending: false,
    });
  });

  it('drops the confirmation on going back or any other result', () => {
    expect(networkApprovalReducer(confirmed, { type: 'back' })).toEqual(idle);
    expect(
      networkApprovalReducer(confirmed, {
        type: 'result',
        outcome: { status: 'conflict' },
      }).confirmation,
    ).toBeNull();
  });

  it('ignores a second submit while one is pending', () => {
    const pending = networkApprovalReducer(confirmed, { type: 'submit' });
    expect(networkApprovalReducer(pending, { type: 'submit' })).toBe(pending);
  });
});

describe('networkApprovalReducer on fresh data and while pending', () => {
  const confirmed = networkApprovalReducer(
    networkApprovalReducer(idle, { type: 'submit' }),
    { type: 'result', outcome: { status: 'confirm', ...confirmation } },
  );

  it('drops a confirmation when fresh data arrives', () => {
    expect(networkApprovalReducer(confirmed, { type: 'refreshed' })).toEqual(
      idle,
    );
  });

  it('keeps the submitted operation through edits, going back and refreshes', () => {
    const pending = networkApprovalReducer(confirmed, { type: 'submit' });
    expect(networkApprovalReducer(pending, { type: 'back' })).toBe(pending);
    expect(networkApprovalReducer(pending, { type: 'refreshed' })).toBe(
      pending,
    );
  });
});

describe('networkProblem', () => {
  const conflict = 'conflict copy';
  const cases: [NetworkOutcome | null, string | null][] = [
    [null, null],
    [{ status: 'ok' }, null],
    [{ status: 'password' }, null],
    [{ status: 'invalid', keys: ['host'] }, null],
    [
      { status: 'invalid', keys: [] },
      'Some details couldn’t be checked. Review the form and try again.',
    ],
    [{ status: 'conflict' }, conflict],
    [
      { status: 'missing' },
      'This workspace or approval no longer exists. Reload to see the current list.',
    ],
  ];

  it.each(cases)(
    'shows an alert for %o only when nothing else will',
    (outcome, expected) => {
      expect(networkProblem(outcome, conflict)).toBe(expected);
    },
  );
});

describe('removalFocus', () => {
  const row = (id: string): NetworkExceptionRow => ({
    id,
    revision: 1,
    workspaceId: WORKSPACE,
    workspaceName: 'Zuripay team',
    label: id,
    scheme: 'https',
    host: 'svc.invented',
    port: 8443,
    address: '10.0.0.1',
    cidr: null,
    smtpTls: null,
    addresses: null,
  });

  it('moves focus to the next row, then the previous one, then Approve', () => {
    const rows = [row('a'), row('b'), row('c')];
    expect(removalFocus(rows, 'b')).toBe('network-remove-c');
    expect(removalFocus(rows, 'c')).toBe('network-remove-b');
    expect(removalFocus([row('a')], 'a')).toBe('network-approve');
  });
});

describe('fieldError', () => {
  it('states the real limits it was given', () => {
    const limits = { labelMax: 80, portMax: 65535 };
    expect(fieldError('label', limits)).toContain('80');
    expect(fieldError('port', limits)).toContain('65535');
    expect(fieldError('label', { ...limits, labelMax: 40 })).toContain('40');
  });
});

describe('confirmationText', () => {
  it('names the destination and only the risks the proposal carries', () => {
    const both = confirmationText(confirmation, 'Ledgerly');
    expect(both.title).toBe(
      'Allow Ledgerly to reach http://feeds.ledgerly.internal:8443.',
    );
    expect(both.body).toContain('256 addresses in 10.20.0.0/24');
    expect(both.body).toContain('aren’t encrypted');
    const plain = confirmationText(
      {
        proposal: { ...proposal, scheme: 'https', cidr: null, host: 'fd00::1' },
        risks: [],
        addresses: null,
      },
      'Ledgerly',
    );
    expect(plain.title).toBe('Allow Ledgerly to reach https://[fd00::1]:8443.');
    expect(plain.body).not.toContain('addresses in');
    expect(plain.body).not.toContain('encrypted');
  });
});
