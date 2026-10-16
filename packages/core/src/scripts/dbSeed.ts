import { eq } from 'drizzle-orm';

import { budgetMonth } from '../budget/budgetMonth.ts';
import { DEFAULT_WORKSPACE_ID, MINUTES_PER_DAY } from '../constants.ts';
import { localDate } from '../dates/localDate.ts';
import { loadBootstrapConfig } from '../config/loadBootstrapConfig.ts';
import { createDb } from '../db/createDb.ts';
import {
  briefs,
  budgets,
  keywordSuggestions,
  mentions,
  projects,
  sources,
} from '../db/schema.ts';
import { createLogger } from '../logger/createLogger.ts';
import { contentHash } from '../mentions/contentHash.ts';
import type { CoreLabel, Sentiment } from '../types.ts';

const SEED_PROJECT = 'Zuripay';
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = MINUTES_PER_DAY * MS_PER_MINUTE;
const POLL_MINUTES = 30;
const SEED_SOURCE_TYPES = [
  'hn',
  'github',
  'bluesky',
  'lobsters',
  'x',
  'reddit',
  'rss',
];
const SANDBOX_MINUTES_AGO = 90;
const SANDBOX_TEXT = 'The Zuripay sandbox shipped a tidy changelog this week.';

interface SeedMention {
  source: string;
  author: string;
  minutesAgo: number;
  text: string;
  matched: string[];
  label: string | null;
  parent: CoreLabel | null;
  sentiment: Sentiment | null;
  relevance: number | null;
  summary: string | null;
  handled?: boolean;
  copies?: { source: string; author: string }[];
}

const zuripayMentions: SeedMention[] = [
  {
    source: 'x',
    author: '@demo_ade',
    minutesAgo: 12,
    text: 'Zuripay charged me twice for one transfer this morning. Abeg, who can help me sort the refund?',
    matched: ['Zuripay', 'transfer'],
    label: 'double_debit',
    parent: 'complaint',
    sentiment: 'angry',
    relevance: 94,
    summary: 'A customer reports a duplicate charge and asks for a refund.',
    copies: [
      { source: 'rss', author: 'Demo payments newsletter' },
      { source: 'bluesky', author: '@demo_ade.example' },
    ],
  },
  {
    source: 'github',
    author: 'demo_sam',
    minutesAgo: 24,
    text: 'The signature matches for ASCII but fails with an emoji in the reference field. Reproduced with the Node SDK.',
    matched: ['signature', 'Node SDK'],
    label: 'bug',
    parent: 'bug',
    sentiment: 'negative',
    relevance: 91,
    summary: 'Webhook signatures fail when the request body contains emoji.',
    copies: [{ source: 'x', author: '@demo_dev' }],
  },
  {
    source: 'hn',
    author: 'demo_tolu',
    minutesAgo: 38,
    text: 'Has anyone tried Zuripay for recurring payments? We need clear settlement times and reliable webhooks.',
    matched: ['Zuripay', 'settlement', 'webhooks'],
    label: 'lead',
    parent: 'lead',
    sentiment: 'neutral',
    relevance: 89,
    summary: 'A developer needs predictable settlement and reliable webhooks.',
  },
  {
    source: 'x',
    author: '@demo_bisi',
    minutesAgo: 46,
    text: 'My transfer still dey pending after the debit. Is there a way to check where it is?',
    matched: ['transfer', 'pending'],
    label: 'pending_transaction',
    parent: 'complaint',
    sentiment: 'negative',
    relevance: 88,
    summary: 'A transfer remains pending after the account was debited.',
  },
  {
    source: 'reddit',
    author: 'demo_mina',
    minutesAgo: 60,
    text: 'Can I retry a payment with the same reference without risking a duplicate charge?',
    matched: ['payment', 'reference'],
    label: 'question',
    parent: 'question',
    sentiment: 'neutral',
    relevance: 83,
    summary: 'A builder asks how to retry a failed payment safely.',
  },
  {
    source: 'bluesky',
    author: '@demo_ife',
    minutesAgo: 120,
    text: 'My transfer landed quickly today and support actually followed up. Nice one, Zuripay.',
    matched: ['Zuripay', 'transfer'],
    label: 'praise',
    parent: 'praise',
    sentiment: 'positive',
    relevance: 76,
    summary: 'A customer praises faster transfers and helpful support.',
  },
  {
    source: 'rss',
    author: 'Demo dev notes',
    minutesAgo: 180,
    text: 'A settlement event would help us reconcile without polling every payment individually.',
    matched: ['settlement', 'payment'],
    label: 'feature_request',
    parent: 'feature_request',
    sentiment: 'neutral',
    relevance: 74,
    summary: 'A developer would like settlement notifications in the SDK.',
  },
  {
    source: 'lobsters',
    author: 'demo_joy',
    minutesAgo: 240,
    text: 'We are comparing payment APIs for a small launch. Good documentation and a test environment matter most.',
    matched: ['payment APIs'],
    label: 'lead',
    parent: 'lead',
    sentiment: 'neutral',
    relevance: 72,
    summary: 'A small team is evaluating regional payment integrations.',
  },
  {
    source: 'x',
    author: '@demo_kemi',
    minutesAgo: 300,
    text: 'Switched our checkout from DemoPay to Zuripay last month. Fewer failed payments so far.',
    matched: ['Zuripay', 'payment'],
    label: 'competitor_mention',
    parent: 'competitor_mention',
    sentiment: 'positive',
    relevance: 69,
    summary: 'A merchant moved from a competitor and sees fewer failures.',
  },
  {
    source: 'x',
    author: '@demo_obi',
    minutesAgo: 360,
    text: 'USSD code for Zuripay transfer no dey work on my line since yesterday.',
    matched: ['Zuripay', 'transfer'],
    label: 'network_ussd',
    parent: 'complaint',
    sentiment: 'negative',
    relevance: 81,
    summary: 'A customer cannot complete transfers through the USSD code.',
  },
  {
    source: 'hn',
    author: 'demo_lee',
    minutesAgo: 420,
    text: 'Payment processors in general are a fun problem space. Zuripay is one of many.',
    matched: ['Zuripay', 'payment'],
    label: 'other',
    parent: 'other',
    sentiment: 'neutral',
    relevance: 31,
    summary: 'A general comment that names the product in passing.',
  },
  {
    source: 'github',
    author: 'demo_ada',
    minutesAgo: 600,
    text: 'The Zuripay settlement docs helped me finish the integration in an afternoon.',
    matched: ['Zuripay', 'settlement'],
    label: 'praise',
    parent: 'praise',
    sentiment: 'positive',
    relevance: 78,
    summary: 'A developer thanks the team for clear settlement docs.',
    handled: true,
  },
  {
    source: 'x',
    author: '@demo_tunde',
    minutesAgo: 720,
    text: 'Zuripay transfer failed but the money left my account. Day two now.',
    matched: ['Zuripay', 'transfer'],
    label: 'failed_transfer',
    parent: 'complaint',
    sentiment: 'angry',
    relevance: 92,
    summary: 'A failed transfer has not been reversed after two days.',
    handled: true,
  },
  {
    source: 'bluesky',
    author: '@demo_nneka',
    minutesAgo: 3,
    text: 'Anyone else seeing Zuripay webhooks arrive late this afternoon?',
    matched: ['Zuripay', 'webhooks'],
    label: null,
    parent: null,
    sentiment: null,
    relevance: null,
    summary: null,
  },
];

const config = loadBootstrapConfig();
const logger = createLogger({ name: 'db:seed' });
const db = createDb(config.DATABASE_URL);
const now = new Date();

function minutesAgo(minutes: number): Date {
  return new Date(now.getTime() - minutes * MS_PER_MINUTE);
}

try {
  const existing = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.name, SEED_PROJECT));
  if (existing.length > 0) {
    logger.info(
      { project: SEED_PROJECT },
      'Seed project already exists, nothing to do',
    );
  } else {
    await db.transaction(async (tx) => {
      const [zuripay] = await tx
        .insert(projects)
        .values({
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: SEED_PROJECT,
          website: 'https://zuripay.example',
          description: 'Payments and settlement APIs for Nigerian businesses.',
          xHandle: 'zuripay_demo',
          packs: ['ng'],
          keywords: [
            'Zuripay',
            'Zuri pay',
            'transfer',
            'settlement',
            'payment',
            'payment APIs',
            'webhooks',
            'signature',
            'Node SDK',
            'reference',
            'pending',
          ],
          negativeKeywords: ['job'],
        })
        .returning({ id: projects.id });
      const [sandbox] = await tx
        .insert(projects)
        .values({
          workspaceId: DEFAULT_WORKSPACE_ID,
          name: 'Zuripay sandbox',
          description: 'A second invented project for the project switcher.',
          keywords: ['Zuripay sandbox'],
        })
        .returning({ id: projects.id });
      if (zuripay === undefined || sandbox === undefined) {
        throw new Error('Seed projects were not created');
      }
      await tx.insert(sources).values([
        ...SEED_SOURCE_TYPES.map((type) => ({
          projectId: zuripay.id,
          type,
          enabled: false,
          pollIntervalMinutes: POLL_MINUTES,
          config:
            type === 'rss' ? { url: 'https://zuripay.example/feed.xml' } : {},
        })),
        {
          projectId: sandbox.id,
          type: 'hn',
          enabled: false,
          pollIntervalMinutes: POLL_MINUTES,
        },
      ]);
      const seeded: { seed: SeedMention; id: string; index: number }[] = [];
      for (const [index, seed] of zuripayMentions.entries()) {
        const classified = {
          relevance: seed.relevance,
          label: seed.label,
          parentLabel: seed.parent,
          sentiment: seed.sentiment,
          summary: seed.summary,
          labelConfidence: seed.label === null ? null : 1,
          classifiedAt:
            seed.label === null ? null : minutesAgo(seed.minutesAgo),
        };
        const [original] = await tx
          .insert(mentions)
          .values({
            projectId: zuripay.id,
            sourceType: seed.source,
            externalId: `seed-${String(index)}`,
            url: `https://zuripay.example/seed/${String(index)}`,
            author: seed.author,
            text: seed.text,
            matchedKeywords: seed.matched,
            createdAt: minutesAgo(seed.minutesAgo),
            contentHash: contentHash(seed.text),
            handled: seed.handled ?? false,
            ...classified,
          })
          .returning({ id: mentions.id });
        if (original === undefined) throw new Error('Seed mention missing');
        seeded.push({ seed, id: original.id, index });
        for (const [copyIndex, copy] of (seed.copies ?? []).entries()) {
          await tx.insert(mentions).values({
            projectId: zuripay.id,
            sourceType: copy.source,
            externalId: `seed-${String(index)}-copy-${String(copyIndex)}`,
            url: `https://zuripay.example/seed/${String(index)}/copy/${String(copyIndex)}`,
            author: copy.author,
            text: seed.text,
            matchedKeywords: seed.matched,
            createdAt: minutesAgo(seed.minutesAgo + copyIndex + 1),
            contentHash: contentHash(seed.text),
            duplicateOf: original.id,
            ...classified,
          });
        }
      }
      await tx.insert(mentions).values({
        projectId: sandbox.id,
        sourceType: 'hn',
        externalId: 'seed-sandbox-0',
        url: 'https://zuripay.example/sandbox/seed/0',
        author: 'demo_sol',
        text: SANDBOX_TEXT,
        matchedKeywords: ['Zuripay sandbox'],
        createdAt: minutesAgo(SANDBOX_MINUTES_AGO),
        contentHash: contentHash(SANDBOX_TEXT),
        relevance: 64,
        label: 'praise',
        parentLabel: 'praise',
        sentiment: 'positive',
        summary: 'A reader likes the changelog.',
        labelConfidence: 1,
        classifiedAt: minutesAgo(SANDBOX_MINUTES_AGO),
      });
      const month = budgetMonth(now);
      await tx.insert(budgets).values([
        {
          projectId: zuripay.id,
          provider: 'x',
          month,
          capUsd: 10,
          spentUsd: 4.24,
          perQuery: {
            '("Zuripay" OR "Zuri pay") -is:retweet': 1.89,
            '"@zuripay_demo" -is:retweet': 1.11,
            '"Zuripay" "alternatives" -is:retweet': 1.24,
          },
        },
        {
          projectId: zuripay.id,
          provider: 'llm',
          month,
          capUsd: 5,
          spentUsd: 1.12,
        },
      ]);
      const briefMention = (externalIndex: number) => {
        const found = seeded.find((entry) => entry.index === externalIndex);
        if (found === undefined) throw new Error('Seed brief mention missing');
        const { seed, id } = found;
        return {
          id,
          url: `https://zuripay.example/seed/${String(externalIndex)}`,
          sourceType: seed.source,
          author: seed.author,
          text: seed.text,
          label: seed.label,
          parentLabel: seed.parent,
          sentiment: seed.sentiment,
          relevance: seed.relevance,
          summary: seed.summary,
          createdAt: minutesAgo(seed.minutesAgo).toISOString(),
        };
      };
      const day = (daysAgo: number) =>
        localDate(new Date(now.getTime() - daysAgo * MS_PER_DAY), 'UTC');
      const period = (daysAgo: number) => ({
        periodStart: new Date(
          now.getTime() - (daysAgo + 1) * MS_PER_DAY,
        ).toISOString(),
        periodEnd: new Date(now.getTime() - daysAgo * MS_PER_DAY).toISOString(),
      });
      const project = { id: zuripay.id, name: SEED_PROJECT };
      await tx.insert(briefs).values([
        {
          projectId: zuripay.id,
          date: day(0),
          body: 'Seeded brief',
          data: {
            project,
            date: day(0),
            ...period(0),
            mentionsSeen: 36,
            relevantCount: 14,
            overview:
              'Double debit reports need a closer look, and two developers are considering the payment API.',
            groups: [
              {
                label: 'double_debit',
                summary:
                  'Several customers report duplicate charges and delayed refunds.',
                mentions: [briefMention(0)],
              },
              {
                label: 'lead',
                summary:
                  'Developers are comparing payment APIs and want reliable webhooks.',
                mentions: [briefMention(2), briefMention(7)],
              },
            ],
            actions: [
              {
                mention: briefMention(0),
                reason:
                  'Check whether today’s duplicate charges share a payment route.',
              },
              {
                mention: briefMention(1),
                reason: 'The report includes an SDK reproduction.',
              },
              {
                mention: briefMention(2),
                reason:
                  'Settlement and webhook reliability are the buying criteria.',
              },
            ],
            quiet: false,
          },
        },
        {
          projectId: zuripay.id,
          date: day(1),
          body: 'Seeded brief',
          data: {
            project,
            date: day(1),
            ...period(1),
            mentionsSeen: 21,
            relevantCount: 9,
            overview: null,
            groups: [
              {
                label: 'pending_transaction',
                summary: null,
                mentions: [briefMention(3)],
              },
            ],
            actions: [{ mention: briefMention(3), reason: null }],
            quiet: false,
          },
        },
        {
          projectId: zuripay.id,
          date: day(2),
          body: 'Quiet day.',
          data: {
            project,
            date: day(2),
            ...period(2),
            mentionsSeen: 4,
            relevantCount: 0,
            overview: null,
            groups: [],
            actions: [],
            quiet: true,
          },
        },
      ]);
      await tx.insert(keywordSuggestions).values([
        {
          projectId: zuripay.id,
          term: 'Zuri pay',
          group: 'misspelling',
          estMonthlyCost: 0.42,
        },
        {
          projectId: zuripay.id,
          term: '#zuridebit',
          group: 'complaint_phrase',
          estMonthlyCost: 1.18,
        },
        {
          projectId: zuripay.id,
          term: 'Zuripay checkout',
          group: 'brand',
          estMonthlyCost: 0.76,
        },
      ]);
    });
    logger.info({ project: SEED_PROJECT }, 'Seeded demo data');
  }
} catch (err) {
  logger.error({ err }, 'Seeding failed');
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
