import type { Socket } from 'node:net';

import type { OutboundResolver, OutboundScope } from '@openlisten/core';
import type { z } from 'zod';

import type {
  alertMentionSchema,
  outputConfigSchema,
  outputPatchSchema,
  linearIssueSchema,
  spikeAlertSchema,
  spikePostSchema,
  spikeSurgeSchema,
  labelCountSchema,
  briefSchema,
} from './schemas.ts';

export type OutputConfig = z.infer<typeof outputConfigSchema>;
export type DigestOutputConfig = Exclude<OutputConfig, { kind: 'linear' }>;
export type LinearOutputConfig = Extract<OutputConfig, { kind: 'linear' }>;
export type LinearIssue = z.infer<typeof linearIssueSchema>;

export interface AlertProject {
  id: string;
  name: string;
}
export type AlertMention = z.infer<typeof alertMentionSchema>;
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
  now: () => Date;
}
export interface SlackBlock {
  type: 'section';
  text: { type: 'mrkdwn'; text: string; verbatim: true };
}

export type OutputPatch = z.infer<typeof outputPatchSchema>;

export interface RouteUpdate {
  name: string | null;
  match: unknown;
  output: OutputConfig;
  briefs: boolean;
}

export interface NewRoute {
  projectId: string;
  name?: string | null;
  match: unknown;
  output: unknown;
  briefs?: boolean;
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
export interface BriefWebhookPayload extends Brief {
  type: 'brief';
}
export type WebhookPayload =
  MentionWebhookPayload | SpikeWebhookPayload | BriefWebhookPayload;
export type Brief = z.infer<typeof briefSchema>;
export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string | undefined;
  password: string | undefined;
  from: string;
  to: string[];
}
export interface BriefEmailMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  disableFileAccess: true;
  disableUrlAccess: true;
}
export interface EmailTransport {
  sendMail: (message: BriefEmailMessage) => Promise<unknown>;
  close: () => void;
}
export interface SmtpNetwork {
  scope: OutboundScope;
  loadPolicy: () => Promise<unknown>;
  resolve?: OutboundResolver;
  ca?: string;
}
export interface OpenedSmtp {
  socket?: Socket;
  closed: boolean;
}
export interface EmailOptions {
  timeoutMs: number;
  network: SmtpNetwork;
  transport?: EmailTransport;
}
