export const mentions = [
  {
    id: 1,
    name: 'Ada O.',
    initials: 'AO',
    source: 'Reddit',
    ago: '12 min ago',
    kind: 'question',
    score: 96,
    title: 'Can Zuripay handle recurring payments for a small team?',
    summary: 'A useful question from a potential customer.',
    quote:
      'We’re moving our subscriptions off spreadsheets. Does Zuripay support recurring payments for a small team, or should we build that ourselves?',
    context:
      'Someone is evaluating the product for a real workflow. The question is specific enough to help you understand what information your documentation might be missing.',
  },
  {
    id: 2,
    name: 'Tomi B.',
    initials: 'TB',
    source: 'GitHub',
    ago: '28 min ago',
    kind: 'bug',
    score: 94,
    title: 'Webhook retries appear to stop after the second attempt',
    summary: 'A reproducible issue needs a closer look.',
    quote:
      'I can reproduce this in the sandbox: the first retry arrives, but the next one never does. I’ve included a minimal example in the issue.',
    context:
      'A concrete report with reproduction details is worth investigating. The original issue is where the full technical context would live.',
  },
  {
    id: 3,
    name: 'Sam K.',
    initials: 'SK',
    source: 'X',
    ago: '43 min ago',
    kind: 'lead',
    score: 91,
    title: 'Looking for a simpler way to collect payments in Nigeria',
    summary: 'A conversation your product may be relevant to.',
    quote:
      'Building a small marketplace and looking for payment tools that work well in Nigeria. Clear docs and a straightforward sandbox would be a huge plus.',
    context:
      'The request overlaps with this invented product’s purpose. A high relevance score helps surface the conversation; it does not replace reading it yourself.',
  },
  {
    id: 4,
    name: 'Chidi E.',
    initials: 'CE',
    source: 'Bluesky',
    ago: '1 hour ago',
    kind: 'praise',
    score: 88,
    title: 'That new payment status page is genuinely helpful',
    summary: 'A small product improvement is getting noticed.',
    quote:
      'Being able to see where a payment is in the process is such a relief. The new Zuripay status page saves us a lot of back and forth.',
    context:
      'Positive mentions can show which improvements are making a difference. This sample highlights a specific workflow benefit rather than a generic compliment.',
  },
  {
    id: 5,
    name: 'Jess R.',
    initials: 'JR',
    source: 'Hacker News',
    ago: '2 hours ago',
    kind: 'question',
    score: 85,
    title: 'How are teams handling reconciliation across providers?',
    summary: 'An adjacent workflow worth understanding.',
    quote:
      'Curious how smaller teams reconcile payments across providers without spending Friday afternoon in a spreadsheet.',
    context:
      'Not every relevant signal names your product. Adjacent questions can reveal needs, vocabulary and workflows to investigate.',
  },
  {
    id: 6,
    name: 'Nneka A.',
    initials: 'NA',
    source: 'Reddit',
    ago: '3 hours ago',
    kind: 'bug',
    score: 83,
    title: 'The sandbox confirmation screen stays on loading',
    summary: 'A test environment issue may slow new users down.',
    quote:
      'Trying the sample checkout in the Zuripay sandbox. Payment goes through, but the confirmation screen keeps loading until I refresh.',
    context:
      'A sandbox problem can block evaluation even when production payments work. Source context helps the team separate a reproducible bug from an isolated report.',
  },
] as const;
export const labels = {
  bug: 'Bug',
  question: 'Question',
  lead: 'Lead',
  praise: 'Praise',
};
