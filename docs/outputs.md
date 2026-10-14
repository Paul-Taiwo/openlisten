# Output adapters

T8/T8b implement `@openlisten/outputs`: `sendDigest`, `sendSpikeAlert`, `createLinearIssue`,
`signWebhook`, `verifyWebhook`, `OutputRejectedError`, `outputConfigSchema`,
and the shared delivery types. Routing, encrypted per-route credentials and
persistent delivery state belong to the worker/core layer.

Validate stored or incoming route configuration with `outputConfigSchema` at
that boundary. Delivery functions accept the resulting typed configuration:

| kind      | Configuration                                                            |
| --------- | ------------------------------------------------------------------------ |
| `slack`   | `webhookUrl`: HTTPS incoming webhook URL                                 |
| `discord` | `webhookUrl`: HTTPS webhook URL; existing query parameters are preserved |
| `webhook` | `url`: HTTP(S) endpoint; `secret`: at least 32 characters                |
| `linear`  | `apiKey`: personal API key; `teamId`: Linear team UUID                   |

URLs cannot contain embedded username/password credentials. Each delivery takes
`OutputOptions` with a required `timeoutMs`, optional injected `fetch`, and
optional clock `now`. There are no automatic request retries or redirects.
The package never logs configuration, response bodies or credentials.

## Digests

`sendDigest(config, { project, mentions }, options)` sends one logical digest.
Empty digests send nothing. Slack and Discord show the label, relevance,
sentiment, source, author, summary (or post text when no summary exists), and
source URL. Slack escapes untrusted `&<>` and disables automatic mention parsing;
source links use controlled markup. Discord escapes untrusted Markdown (including masked links). Source URLs can come from a
feed, so Markdown characters in them (`()[]<>*|` and backticks) are
percent-encoded in the path, query and fragment before posting; the host is
kept as is, and any userinfo is dropped. Discord disables all mention notifications
with `allowed_mentions.parse = []` and uses `wait=true` to confirm persistence.

Long content is preserved across multiple requests. Slack sections stay within
3,000 characters and messages within 50 blocks. Discord uses content-only
messages of at most 2,000 characters, avoiding embed limits. Splitting preserves
Unicode code points and Slack escape entities. If a later request fails, retries
may repeat earlier messages: these webhook APIs provide no general idempotency
key. The caller owns retry scheduling and persistent delivery state.

Platform references: [Slack Block Kit](https://docs.slack.dev/block-kit/),
[Slack sections](https://docs.slack.dev/reference/block-kit/blocks/section-block/),
[Discord webhook execution](https://docs.discord.com/developers/resources/webhook#execute-webhook).

## Signed webhooks

The mention-digest body is JSON `{ type: 'mentions', project, mentions, sentAt }`;
dates serialize as ISO strings. Spike event bodies are described below.
The sender signs the exact UTF-8 body with HMAC-SHA256:

```text
X-Openlisten-Timestamp: <unix seconds>
X-Openlisten-Signature: v1=<hex HMAC-SHA256(secret, timestamp + "." + body)>
```

`signWebhook(secret, timestamp, body)` returns the complete `v1=...` value.
`verifyWebhook(secret, timestamp, body, signature)` checks its format and compares
MAC bytes with `timingSafeEqual`. Receivers must use the original request body,
not reserialized JSON, and enforce their own timestamp freshness/replay policy.
Any HTTP 2xx acknowledges a generic webhook; no response body is required.

## Linear issues

`createLinearIssue(config, { project, mention }, options)` first queries Linear's
`attachmentsForURL`, including archived items. An existing attachment returns
`{ created: false, issueUrl }`. Otherwise it creates an issue and attaches the
mention URL. Issue titles are limited to 250 characters; descriptions retain
source metadata and the full post. The description is Markdown, so the
untrusted fields (author, summary, post text) are backslash-escaped and the
source URL is percent-encoded the same way as for Discord; a post cannot add
links or images to the issue.

A stable client UUID, derived from the team UUID and exact mention URL, lets a
retry find an issue whose creation succeeded but whose attachment or response
failed. The attachment is completed before returning success. Concurrent calls
use the same ID; a create error triggers a remote lookup to recover a committed
issue. If the lookup finds nothing, the original failure is propagated. The
result reports `created: false` when an existing issue was recovered, including
an ambiguous create response. No database access is needed by this adapter.

References: [Linear attachments](https://linear.app/developers/attachments),
[GraphQL API](https://linear.app/developers/graphql),
[official SDK schema](https://github.com/linear/linear/tree/master/packages/sdk).

## Failures

HTTP 4xx except 429 throws `OutputRejectedError(status, { cause })`. Linear
GraphQL authentication/authorization/validation codes are also definitive.
Network failures, timeouts, 5xx, 429, malformed successful acknowledgements,
and unknown GraphQL errors remain retryable errors for the caller.

Linear also reports rate limits as HTTP 400 with GraphQL code `RATELIMITED`;
that documented exception remains retryable. Partial GraphQL data is never
accepted when errors are present. See [Linear rate limits](https://linear.app/developers/rate-limiting).

Tests use mocked HTTP only, including digest limits, mention suppression, exact
signature verification, Linear URL dedupe and interrupted-create recovery.

## Spike alerts (T8b)

`sendSpikeAlert(config, alert, options)` accepts the same Slack, Discord or generic
webhook configuration as a digest. Detection, selection of top posts, delivery
records and the decision to grant X surge time belong to the worker.

Chat alerts start with `URGENT: conversation spike for <project>`. They show the
detection time, raw mention count, distinct author count and window, baseline
per window, founder-weighted
count, number of founder-tagged posts, label counts (including `unlabelled`), and
the provided top posts with source links, dates, relevance and founder handles.
Chat previews prefer each post’s summary and fall back to its text. Previews
are capped at 280 UTF-16 units including an ellipsis; author names are capped
at 80 units. Both limits preserve Unicode characters, without splitting a
Unicode code point; raw post text and summaries remain uncapped in webhooks.
Unclassified posts display `unlabelled` and `unscored`. Alerts with no selected
top posts still send their counts and surge decision.

When `surge` is present, the alert displays requested and granted hours, projected
USD cost, remaining USD budget and the end time. A zero grant says that surge was
skipped because it would exceed the X cap. With `surge: null` (no X source), no
surge line is shown. Chat baselines, weighted counts and hours display at most one decimal place,
without a trailing `.0`; webhook numbers retain their original precision.
Formatting does not estimate spend or start polling.

Spike delivery shares digest escaping, URL normalization, Unicode-safe splitting,
mention suppression, request timeouts, signing and error behavior. A partial
multi-message failure stops further sends and propagates to the caller; retrying
can repeat previously sent parts.

Signed webhook events now carry a discriminator:

- Mention digests: `{ type: 'mentions', project, mentions, sentAt }`.
- Spike alerts: `{ type: 'spike', ...alert, sentAt }`.

The shared `spikeAlertSchema` parses stored JSON events and restores dates.
`SpikeAlert`, `SpikePost`, `SpikeSurge` and `LabelCount` are inferred from the
shared schemas and exported by the package. Authors are a nonnegative integer,
and every post includes a nullable summary.

The entire spike object is preserved, including nullable fields, the original
post URLs, detection/window counts, label counts and surge decision. Dates are ISO
strings in JSON. Signatures cover the exact discriminator-bearing body. Receivers
should branch on `type` before interpreting the event; `type: 'mentions'` is an
additive field to the earlier digest webhook payload.
