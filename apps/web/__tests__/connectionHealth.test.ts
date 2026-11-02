import { describe, expect, it } from 'vitest';

import { connectionHealth } from '../lib/routes/connectionHealth.ts';

const healthy = {
  readable: true,
  unresolved: false,
  closed: false,
  reconnect: false,
  usable: true,
};

describe('connectionHealth', () => {
  it('puts unresolved work ahead of a pending disconnect, and both ahead of other states', () => {
    expect(connectionHealth(healthy)).toBe('connected');
    expect(connectionHealth({ ...healthy, usable: false })).toBe('paused-app');
    expect(
      connectionHealth({ ...healthy, reconnect: true, usable: false }),
    ).toBe('needs-reconnect');
    expect(
      connectionHealth({ ...healthy, closed: true, reconnect: true }),
    ).toBe('disconnect-pending');
    expect(
      connectionHealth({ ...healthy, closed: true, unresolved: true }),
    ).toBe('needs-resolution');
    expect(
      connectionHealth({ ...healthy, readable: false, unresolved: true }),
    ).toBe('unreadable');
  });
});
