import { LINEAR_PAYLOAD_VERSION } from '@openlisten/core';

import {
  LINEAR_ATTACHMENTS_QUERY,
  LINEAR_RECOVERY_QUERY,
  LINEAR_CREATE_MUTATION,
  LINEAR_ATTACH_MUTATION,
  LINEAR_TITLE_LIMIT,
} from '../constants.ts';
import { OutputRejectedError } from '../http/outputRejectedError.ts';
import {
  linearAttachmentsSchema,
  linearRecoverySchema,
  linearCreateSchema,
  linearAttachSchema,
} from '../schemas.ts';
import { markdownSafeUrl } from '../text/markdownSafeUrl.ts';
import { splitText } from '../text/splitText.ts';
import { escapeLinearMarkdown } from './escapeLinearMarkdown.ts';
import type {
  LinearIssue,
  LinearIssueRequest,
  LinearIssueResult,
  LinearTransport,
} from '../types.ts';
import { linearIssueId } from './linearIssueId.ts';
import { LinearUncertainError } from './linearUncertainError.ts';
import { LinearWithdrawnError } from './linearWithdrawnError.ts';

export async function createLinearIssue(
  transport: LinearTransport,
  request: LinearIssueRequest,
): Promise<LinearIssueResult> {
  const { project, mention } = request;
  const id = linearIssueId(transport.teamId, mention.url);
  const evidence = (issue: LinearIssue | undefined) =>
    issue === undefined ? null : { id: issue.id, url: issue.url };
  const attached = await transport.send(
    'attachment-lookup',
    id,
    LINEAR_ATTACHMENTS_QUERY,
    { url: mention.url },
    linearAttachmentsSchema,
    (value) => ({
      version: LINEAR_PAYLOAD_VERSION,
      operation: 'attachment-lookup',
      outcome: 'ok',
      linked: evidence(value.attachmentsForURL.nodes[0]?.issue),
    }),
  );
  const linked = attached.attachmentsForURL.nodes[0]?.issue;
  if (linked !== undefined) return { created: false, issueUrl: linked.url };

  const recover = async () => {
    const found = await transport.send(
      'issue-lookup',
      id,
      LINEAR_RECOVERY_QUERY,
      { id },
      linearRecoverySchema,
      (value) => ({
        version: LINEAR_PAYLOAD_VERSION,
        operation: 'issue-lookup',
        outcome: 'ok',
        issue: evidence(value.issues.nodes[0]),
      }),
    );
    return found.issues.nodes[0];
  };
  let issue = await recover();
  let created = false;
  if (issue === undefined) {
    try {
      const result = await transport.send(
        'issue-create',
        id,
        LINEAR_CREATE_MUTATION,
        {
          input: {
            id,
            teamId: transport.teamId,
            title:
              splitText(
                `[${project.name}] ${mention.summary ?? mention.text}`
                  .replace(/\s+/g, ' ')
                  .trim(),
                LINEAR_TITLE_LIMIT,
              )[0] ?? 'Openlisten mention',
            description: [
              `Source: ${markdownSafeUrl(mention.url)}`,
              ...[
                `Label: ${mention.label} (${mention.parentLabel})`,
                `Relevance: ${String(mention.relevance)}/100; sentiment: ${mention.sentiment}`,
                `Author: ${mention.author ?? 'unknown'}; platform: ${mention.sourceType}`,
                mention.summary ?? '',
                mention.text,
              ].map(escapeLinearMarkdown),
            ].join('\n\n'),
          },
        },
        linearCreateSchema,
        (value) => ({
          version: LINEAR_PAYLOAD_VERSION,
          operation: 'issue-create',
          outcome: 'ok',
          issue: {
            id: value.issueCreate.issue.id,
            url: value.issueCreate.issue.url,
          },
        }),
      );
      ({ issue } = result.issueCreate);
      created = true;
    } catch (error) {
      if (
        error instanceof LinearUncertainError ||
        error instanceof LinearWithdrawnError ||
        (error instanceof OutputRejectedError &&
          error.status !== 400 &&
          error.status !== 409)
      )
        throw error;
      issue = await recover();
      if (issue === undefined) throw error;
    }
  }
  await transport.send(
    'attachment-create',
    id,
    LINEAR_ATTACH_MUTATION,
    {
      input: {
        issueId: issue.id,
        title: 'Openlisten mention',
        url: mention.url,
      },
    },
    linearAttachSchema,
    () => ({
      version: LINEAR_PAYLOAD_VERSION,
      operation: 'attachment-create',
      outcome: 'ok',
    }),
  );
  return { created, issueUrl: issue.url };
}
