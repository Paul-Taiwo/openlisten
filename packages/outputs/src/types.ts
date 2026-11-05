import type { Socket } from 'node:net';

import type {
  DbTransaction,
  LinearAdmissionRequest,
  LinearFinish,
  LinearReceipt,
  LinearRequestOperation,
  OutboundFetch,
  OutboundResolver,
  OutboundScope,
} from '@openlisten/core';
import type { z } from 'zod';

import type {
  alertMentionSchema,
  manualOutputConfigSchema,
  outputConfigSchema,
  outputPatchSchema,
  linearIssueSchema,
  briefPileOnSchema,
  spikeAlertSchema,
  spikePostSchema,
  spikeSurgeSchema,
  labelCountSchema,
  briefSchema,
} from './schemas.ts';

export type OutputConfig = z.infer<typeof outputConfigSchema>;
export type DigestOutputConfig = Exclude<OutputConfig, { kind: 'linear' }>;
export type LinearOutputConfig = Extract<OutputConfig, { kind: 'linear' }>;
export type ManualOutputConfig = z.infer<typeof manualOutputConfigSchema>;
export interface LinearAccess {
  teamId: string;
  authorization: string;
}
export interface LinearTransport {
  teamId: string;
  send<T>(
    operation: LinearRequestOperation,
    issueId: string | null,
    query: string,
    variables: Record<string, unknown>,
    schema: z.ZodType<T>,
    receipt: (value: T) => LinearReceipt,
  ): Promise<T>;
}
export type ConnectedLinearAccess = Pick<
  LinearAdmissionRequest,
  'binding' | 'authorization' | 'expiresAt' | 'authorize'
>;
export interface ConnectedLinearTransport extends LinearTransport {
  settle(
    record: ((tx: DbTransaction) => Promise<'recorded' | 'fenced'>) | null,
  ): Promise<LinearFinish | 'idle'>;
}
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
  fetch: OutboundFetch;
  now: () => Date;
}
export type SlackBlock =
  | {
      type: 'section';
      text: { type: 'mrkdwn'; text: string; verbatim: true };
    }
  | { type: 'divider' };

export type OutputPatch = z.infer<typeof outputPatchSchema>;

export interface RouteUpdate {
  name: string | null;
  match: unknown;
  output: OutputConfig;
  briefs: boolean;
}

export interface NewRoute {
  id?: string;
  connectionId?: string;
  projectId: string;
  name?: string | null;
  match: unknown;
  output: unknown;
  briefs?: boolean;
}

export type SpikePost = z.infer<typeof spikePostSchema>;
export type SpikeSurge = z.infer<typeof spikeSurgeSchema>;
export type SpikeAlert = z.infer<typeof spikeAlertSchema>;
export type BriefPileOn = z.infer<typeof briefPileOnSchema>;
export type LabelCount = z.infer<typeof labelCountSchema>;
export interface ChatSection {
  text: string;
  url?: string;
  linkLabel?: string;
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
  user: string | undefined;
  password: string | undefined;
  from: string;
  to: string[];
}
export interface AccountEmailContent {
  preheader: string;
  heading: string;
  body: string;
  action: { label: string; url: string };
  note: string;
}

export interface EmailMessage {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  disableFileAccess: true;
  disableUrlAccess: true;
}
export interface EmailTransport {
  sendMail: (message: EmailMessage) => Promise<unknown>;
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
export interface OAuthCodeExchange {
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
}
export interface LinearCodeExchange extends OAuthCodeExchange {
  codeVerifier: string;
}
export interface SlackGrant {
  webhookUrl: string;
  channelId: string;
  channelName: string;
  teamId: string;
  teamName: string;
  configurationUrl: string | null;
}
export interface DiscordGrant {
  webhookUrl: string;
  webhookId: string;
  webhookToken: string;
  channelId: string;
  guildId: string;
  name: string;
}
export interface LinearGrant {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  scopes: string[];
}
export type OAuthRejection = 'grant' | 'client';
export interface LinearRefresh {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}
export interface LinearTeamsPage {
  organization: { id: string; name: string };
  teams: { id: string; name: string }[];
  next: string | null;
}
