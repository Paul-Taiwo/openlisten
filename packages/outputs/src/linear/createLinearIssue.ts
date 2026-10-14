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
  LinearOutputConfig,
  LinearIssueRequest,
  LinearIssueResult,
  OutputOptions,
} from '../types.ts';
import { linearIssueId } from './linearIssueId.ts';
import { linearRequest } from './linearRequest.ts';

export async function createLinearIssue(
  output: LinearOutputConfig,
  request: LinearIssueRequest,
  options: OutputOptions,
): Promise<LinearIssueResult> {
  const { project, mention } = request;
  const attached = await linearRequest(
    output,
    LINEAR_ATTACHMENTS_QUERY,
    { url: mention.url },
    linearAttachmentsSchema,
    options,
  );
  const linked = attached.attachmentsForURL.nodes[0]?.issue;
  if (linked !== undefined) return { created: false, issueUrl: linked.url };

  const id = linearIssueId(output.teamId, mention.url);
  const recover = async () => {
    const found = await linearRequest(
      output,
      LINEAR_RECOVERY_QUERY,
      { id },
      linearRecoverySchema,
      options,
    );
    return found.issues.nodes[0];
  };
  let issue = await recover();
  let created = false;
  if (issue === undefined) {
    try {
      const result = await linearRequest(
        output,
        LINEAR_CREATE_MUTATION,
        {
          input: {
            id,
            teamId: output.teamId,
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
        options,
      );
      ({ issue } = result.issueCreate);
      created = true;
    } catch (error) {
      if (
        error instanceof OutputRejectedError &&
        error.status !== 400 &&
        error.status !== 409
      )
        throw error;
      issue = await recover();
      if (issue === undefined) throw error;
    }
  }
  await linearRequest(
    output,
    LINEAR_ATTACH_MUTATION,
    {
      input: {
        issueId: issue.id,
        title: 'Openlisten mention',
        url: mention.url,
      },
    },
    linearAttachSchema,
    options,
  );
  return { created, issueUrl: issue.url };
}
