import {
  SLACK_CLIENT_ERRORS,
  SLACK_GRANT_ERRORS,
  SLACK_OAUTH_ACCESS_URL,
  SLACK_OAUTH_SCOPE,
  SLACK_WEBHOOK_HOST,
  SLACK_WEBHOOK_PATH,
} from '../constants.ts';
import { slackOAuthResponseSchema } from '../schemas.ts';
import type { OAuthCodeExchange, OutputOptions, SlackGrant } from '../types.ts';
import { OAuthRejectedError } from './oauthRejectedError.ts';
import { oauthRejection } from './oauthRejection.ts';
import { postOAuthForm } from './postOAuthForm.ts';
import { slackConfigurationUrl } from './slackConfigurationUrl.ts';

export async function exchangeSlackCode(
  exchange: OAuthCodeExchange,
  options: OutputOptions,
): Promise<SlackGrant> {
  const { status, body } = await postOAuthForm(
    SLACK_OAUTH_ACCESS_URL,
    { code: exchange.code, redirect_uri: exchange.redirectUri },
    exchange,
    options,
  );
  const parsed = slackOAuthResponseSchema.safeParse(body);
  if (status !== 200 || !parsed.success)
    throw new Error('Slack returned an unexpected response');
  if (!parsed.data.ok) {
    const reason = oauthRejection(
      parsed.data.error,
      SLACK_CLIENT_ERRORS,
      SLACK_GRANT_ERRORS,
    );
    throw reason === null
      ? new Error('Slack returned an unknown error')
      : new OAuthRejectedError(reason);
  }
  const { scope, team, incoming_webhook: webhook } = parsed.data;
  const url = URL.parse(webhook.url);
  if (
    !scope.split(',').includes(SLACK_OAUTH_SCOPE) ||
    url?.protocol !== 'https:' ||
    url.hostname !== SLACK_WEBHOOK_HOST ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    !url.pathname.startsWith(SLACK_WEBHOOK_PATH)
  )
    throw new Error('Slack returned an unexpected webhook');
  return {
    webhookUrl: url.toString(),
    channelId: webhook.channel_id,
    channelName: webhook.channel,
    teamId: team.id,
    teamName: team.name,
    configurationUrl: slackConfigurationUrl(webhook.configuration_url),
  };
}
