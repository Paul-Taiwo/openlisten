import { lookup } from 'node:dns/promises';

import type { OutboundResolver } from '../types.ts';

export const systemResolver: OutboundResolver = (host) =>
  lookup(host, { all: true, verbatim: true });
