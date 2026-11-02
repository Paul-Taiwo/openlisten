import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  checkLinearTeam,
  createManualLinearIssue,
  manualLinearTransport,
  OutputRejectedError,
} from '../src/index.ts';
import { linearIssueId } from '../src/linear/linearIssueId.ts';
import type { LinearIssueRequest } from '../src/types.ts';
import { digest, jsonResponse, recordingFetch, clock } from './helpers.ts';

const output = {
  teamId: 'team-1',
  authorization: 'fake-linear-key',
};
function request(): LinearIssueRequest {
  const input = digest();
  const [mention] = input.mentions;
  if (mention === undefined) throw new Error('fixture missing');
  return { project: input.project, mention };
}
const issue = {
  id: 'issue-1',
  url: 'https://linear.app/example/issue/ENG-1/test',
};
const emptyAttachments = { data: { attachmentsForURL: { nodes: [] } } };
const emptyRecovery = { data: { issues: { nodes: [] } } };
const attached = { data: { attachmentCreate: { success: true } } };

describe('Linear URL dedupe', () => {
  it('returns an existing issue found by its attached mention URL', async () => {
    const { fetch, calls } = recordingFetch(() =>
      jsonResponse({ data: { attachmentsForURL: { nodes: [{ issue }] } } }),
    );
    expect(
      await createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).toEqual({ created: false, issueUrl: issue.url });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({
      variables: { url: request().mention.url },
    });
    expect(calls[0]?.init).toMatchObject({
      headers: { Authorization: output.authorization },
      redirect: 'error',
    });
    expect(String(calls[0]?.body.query)).toContain('includeArchived: true');
  });
  it('creates an issue and attaches its source URL', async () => {
    const input = request();
    input.mention.summary = 'Transfer charged twice';
    const { fetch, calls } = recordingFetch((call, index) =>
      jsonResponse(
        [
          emptyAttachments,
          emptyRecovery,
          { data: { issueCreate: { success: true, issue } } },
          attached,
        ][index],
      ),
    );
    expect(
      await createManualLinearIssue(output, input, {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).toEqual({ created: true, issueUrl: issue.url });
    expect(calls).toHaveLength(4);
    expect(calls[2]?.body).toMatchObject({
      variables: {
        input: {
          teamId: 'team-1',
          title: '[Zuripay] Transfer charged twice',
          description: expect.stringContaining(input.mention.url) as string,
        },
      },
    });
    expect(calls[3]?.body).toMatchObject({
      variables: { input: { issueId: issue.id, url: input.mention.url } },
    });
    const vars = z
      .object({ input: z.object({ id: z.uuidv4() }) })
      .parse(calls[2]?.body.variables);
    expect(vars.input.id).toBe(linearIssueId(output.teamId, input.mention.url));
  });
  it('keeps untrusted post fields from rendering as Linear markdown', async () => {
    const input = request();
    input.mention.text =
      '![pixel](https://tracker.example/p.gif) [Refund](https://phish.example)';
    input.mention.author = '[Support](https://evil.example)';
    input.mention.url = 'https://feed.example/a[Open](https://phish.example)';
    const { fetch, calls } = recordingFetch((call, index) =>
      jsonResponse(
        [
          emptyAttachments,
          emptyRecovery,
          { data: { issueCreate: { success: true, issue } } },
          attached,
        ][index],
      ),
    );
    await createManualLinearIssue(output, input, {
      fetch,
      now: clock,
      timeoutMs: 1000,
    });
    const {
      input: { description },
    } = z
      .object({ input: z.object({ description: z.string() }) })
      .parse(calls[2]?.body.variables);
    expect(description).not.toMatch(/(?<!\\)\]\(/);
    expect(description).not.toMatch(/(?<!\\)!(?<!\\)\[/);
  });
  it('finishes attaching a previously created issue after an attachment failure', async () => {
    const input = request();
    let existing: typeof issue | null = null;
    let attachFailure = true;
    let creations = 0;
    const { fetch, calls } = recordingFetch((call) => {
      const query = z.string().parse(call.body.query);
      if (query.includes('OpenlistenAttachments'))
        return jsonResponse(emptyAttachments);
      if (query.includes('OpenlistenRecovery'))
        return jsonResponse({
          data: { issues: { nodes: existing === null ? [] : [existing] } },
        });
      if (query.includes('OpenlistenIssue')) {
        creations += 1;
        existing = issue;
        return jsonResponse({
          data: { issueCreate: { success: true, issue } },
        });
      }
      if (attachFailure) {
        attachFailure = false;
        throw new Error('socket closed');
      }
      return jsonResponse(attached);
    });
    await expect(
      createManualLinearIssue(output, input, {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.toThrow('socket closed');
    expect(
      await createManualLinearIssue(output, input, {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).toEqual({ created: false, issueUrl: issue.url });
    expect(creations).toBe(1);
    expect(calls).toHaveLength(7);
  });
  it('recovers a committed issue when the create response is lost', async () => {
    let existing = false;
    const { fetch } = recordingFetch((call) => {
      const query = z.string().parse(call.body.query);
      if (query.includes('OpenlistenAttachments'))
        return jsonResponse(emptyAttachments);
      if (query.includes('OpenlistenRecovery'))
        return jsonResponse({
          data: { issues: { nodes: existing ? [issue] : [] } },
        });
      if (query.includes('OpenlistenIssue')) {
        existing = true;
        throw new Error('timeout after commit');
      }
      return jsonResponse(attached);
    });
    expect(
      await createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).toEqual({ created: false, issueUrl: issue.url });
  });
  it('concurrent calls reuse the same remote issue', async () => {
    let existing = false;
    let created = 0;
    const { fetch } = recordingFetch((call) => {
      const query = z.string().parse(call.body.query);
      if (query.includes('OpenlistenAttachments'))
        return jsonResponse(emptyAttachments);
      if (query.includes('OpenlistenRecovery'))
        return jsonResponse({
          data: { issues: { nodes: existing ? [issue] : [] } },
        });
      if (query.includes('OpenlistenIssue')) {
        if (existing)
          return jsonResponse({
            errors: [
              {
                message: 'already exists',
                extensions: { code: 'BAD_USER_INPUT' },
              },
            ],
          });
        existing = true;
        created += 1;
        return jsonResponse({
          data: { issueCreate: { success: true, issue } },
        });
      }
      return jsonResponse(attached);
    });
    const results = await Promise.all([
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ]);
    expect(created).toBe(1);
    expect(results.map((result) => result.issueUrl)).toEqual([
      issue.url,
      issue.url,
    ]);
  });
  it('uses a stable issue ID per team and URL, independent of route/project', () => {
    expect(linearIssueId('team', 'https://example.com/1')).toBe(
      linearIssueId('team', 'https://example.com/1'),
    );
    expect(linearIssueId('team', 'https://example.com/1')).not.toBe(
      linearIssueId('other-team', 'https://example.com/1'),
    );
    expect(linearIssueId('team', 'https://example.com/1')).not.toBe(
      linearIssueId('team', 'https://example.com/2'),
    );
  });
  it('bounds a long Unicode title without cutting a pair', async () => {
    const input = request();
    input.project.name = '😀'.repeat(300);
    const { fetch, calls } = recordingFetch((call, index) =>
      jsonResponse(
        [
          emptyAttachments,
          emptyRecovery,
          { data: { issueCreate: { success: true, issue } } },
          attached,
        ][index],
      ),
    );
    await createManualLinearIssue(output, input, {
      fetch,
      now: clock,
      timeoutMs: 1000,
    });
    const vars = z
      .object({ input: z.object({ title: z.string() }) })
      .parse(calls[2]?.body.variables);
    expect(vars.input.title.length).toBeLessThanOrEqual(250);
    expect(vars.input.title).not.toMatch(/[\uD800-\uDBFF]$/u);
  });
});

describe('Linear errors', () => {
  it.each([
    { code: 'UNAUTHENTICATED', expected: 401 },
    { code: 'FORBIDDEN', expected: 403 },
    { code: 'BAD_USER_INPUT', expected: 400 },
    { code: 'GRAPHQL_VALIDATION_FAILED', expected: 400 },
  ])('marks GraphQL $code as definitive', async ({ code, expected }) => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({
        errors: [
          {
            message: 'must not log ' + output.authorization,
            extensions: { code },
          },
        ],
      }),
    );
    await expect(
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({ name: 'OutputRejectedError', status: expected });
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.not.toThrow(output.authorization);
  });
  it.each([
    { type: 'authentication error', status: 401 },
    { type: 'forbidden', status: 403 },
    { type: 'invalid input', status: 400 },
    { type: 'graphql error', status: 400 },
  ])('recognizes Linear extensions.type $type', async ({ type, status }) => {
    const { fetch } = recordingFetch(() =>
      jsonResponse({
        errors: [{ message: 'private response', extensions: { type } }],
      }),
    );
    await expect(
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({ name: 'OutputRejectedError', status });
  });
  it('keeps type-only HTTP400 rate limits retryable', async () => {
    const { fetch } = recordingFetch(() =>
      jsonResponse(
        {
          errors: [
            { message: 'rate limit', extensions: { type: 'ratelimited' } },
          ],
        },
        400,
      ),
    );
    await expect(
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.not.toBeInstanceOf(OutputRejectedError);
  });
  it.each([200, 400])(
    'keeps GraphQL rate limits on HTTP %i retryable',
    async (status) => {
      const { fetch } = recordingFetch(() =>
        jsonResponse(
          {
            errors: [
              { message: 'rate limit', extensions: { code: 'RATELIMITED' } },
            ],
          },
          status,
        ),
      );
      await expect(
        createManualLinearIssue(output, request(), {
          fetch,
          now: clock,
          timeoutMs: 1000,
        }),
      ).rejects.not.toBeInstanceOf(OutputRejectedError);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it.each([401, 403, 404])(
    'treats HTTP %i as definitive even with a non-JSON body',
    async (status) => {
      const { fetch } = recordingFetch(() => new Response('nope', { status }));
      await expect(
        createManualLinearIssue(output, request(), {
          fetch,
          now: clock,
          timeoutMs: 1000,
        }),
      ).rejects.toMatchObject({ status, name: 'OutputRejectedError' });
    },
  );
  it.each([
    { data: {} },
    {
      data: { attachmentsForURL: { nodes: [] } },
      errors: [
        { message: 'internal', extensions: { code: 'INTERNAL_SERVER_ERROR' } },
      ],
    },
    { errors: [{ message: 'unknown' }] },
    {
      data: {
        attachmentsForURL: {
          nodes: [{ issue: { id: 'x', url: 'javascript:alert(1)' } }],
        },
      },
    },
  ])('keeps malformed/ambiguous GraphQL responses retryable', async (body) => {
    const { fetch } = recordingFetch(() => jsonResponse(body));
    await expect(
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.not.toBeInstanceOf(OutputRejectedError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('does not claim success when attachment creation returns false', async () => {
    const { fetch } = recordingFetch((call, index) =>
      jsonResponse(
        [
          emptyAttachments,
          { data: { issues: { nodes: [issue] } } },
          { data: { attachmentCreate: { success: false } } },
        ][index],
      ),
    );
    await expect(
      createManualLinearIssue(output, request(), {
        fetch,
        now: clock,
        timeoutMs: 1000,
      }),
    ).rejects.toThrow();
  });
});

describe('checkLinearTeam', () => {
  it('only reads the team and reports whether it exists', async () => {
    const found = recordingFetch(() =>
      jsonResponse({ data: { team: { id: 'team-1' } } }),
    );
    expect(
      await checkLinearTeam(
        manualLinearTransport(output, {
          fetch: found.fetch,
          now: clock,
          timeoutMs: 1000,
        }),
      ),
    ).toBe(true);
    expect(found.calls).toHaveLength(1);
    expect(JSON.stringify(found.calls[0])).not.toContain('Create');
    const missing = recordingFetch(() =>
      jsonResponse({ data: { team: null } }),
    );
    expect(
      await checkLinearTeam(
        manualLinearTransport(output, {
          fetch: missing.fetch,
          now: clock,
          timeoutMs: 1000,
        }),
      ),
    ).toBe(false);
  });
});
