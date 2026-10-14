import type { CoreLabel, Sentiment } from '@openlisten/core';
import type { z } from 'zod';

import type {
  outputConfigSchema,
  linearIssueSchema,
  spikeAlertSchema,
  spikePostSchema,
  spikeSurgeSchema,
  labelCountSchema,
} from './schemas.ts';

export type OutputConfig = z.infer<typeof outputConfigSchema>;
export type DigestOutputConfig = Exclude<OutputConfig, { kind: 'linear' }>;
export type LinearOutputConfig = Extract<OutputConfig, { kind: 'linear' }>;
export type LinearIssue = z.infer<typeof linearIssueSchema>;

export interface AlertProject {
  id: string;
  name: string;
}
export interface AlertMention {
  id: string;
  url: string;
  sourceType: string;
  author: string | null;
  text: string;
  label: string;
  parentLabel: CoreLabel;
  sentiment: Sentiment;
  relevance: number;
  summary: string | null;
  createdAt: Date;
}
export interface Digest {
  project: AlertProject;
  mentions: AlertMention[];
}
export interface LinearIssueRequest {
  project: AlertProject;
  mention: AlertMention;
}
export interface LinearIssueResult {
  created: boolean;
  issueUrl: string;
}
export interface OutputOptions {
  timeoutMs: number;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
}
export interface SlackBlock {
  type: 'section';
  text: { type: 'mrkdwn'; text: string; verbatim: true };
}

export interface NewRoute {
  projectId: string;
  match: unknown;
  output: unknown;
}

export type SpikePost = z.infer<typeof spikePostSchema>;
export type SpikeSurge = z.infer<typeof spikeSurgeSchema>;
export type SpikeAlert = z.infer<typeof spikeAlertSchema>;
export type LabelCount = z.infer<typeof labelCountSchema>;
export interface ChatSection {
  text: string;
  url?: string;
}
export interface MentionWebhookPayload extends Digest {
  type: 'mentions';
}
export interface SpikeWebhookPayload extends SpikeAlert {
  type: 'spike';
}
export type WebhookPayload = MentionWebhookPayload | SpikeWebhookPayload;
