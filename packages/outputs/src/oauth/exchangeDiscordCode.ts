import {
  DISCORD_OAUTH_SCOPE,
  DISCORD_OAUTH_TOKEN_URL,
  DISCORD_WEBHOOK_BASE,
} from '../constants.ts';
import { discordOAuthResponseSchema } from '../schemas.ts';
import type {
  DiscordGrant,
  OAuthCodeExchange,
  OutputOptions,
} from '../types.ts';
import { oauthFailure } from './oauthFailure.ts';
import { postOAuthForm } from './postOAuthForm.ts';

export async function exchangeDiscordCode(
  exchange: OAuthCodeExchange,
  options: OutputOptions,
): Promise<DiscordGrant> {
  const { status, body } = await postOAuthForm(
    DISCORD_OAUTH_TOKEN_URL,
    {
      grant_type: 'authorization_code',
      code: exchange.code,
      redirect_uri: exchange.redirectUri,
    },
    exchange,
    options,
  );
  if (status !== 200) throw oauthFailure(body);
  const parsed = discordOAuthResponseSchema.safeParse(body);
  if (!parsed.success)
    throw new Error('Discord returned an unexpected response');
  const { scope, webhook } = parsed.data;
  const webhookUrl = `${DISCORD_WEBHOOK_BASE}${webhook.id}/${webhook.token}`;
  if (
    !scope.split(' ').includes(DISCORD_OAUTH_SCOPE) ||
    (webhook.url !== undefined && webhook.url !== webhookUrl)
  )
    throw new Error('Discord returned an unexpected webhook');
  return {
    webhookUrl,
    webhookId: webhook.id,
    webhookToken: webhook.token,
    channelId: webhook.channel_id,
    guildId: webhook.guild_id,
    name: webhook.name,
  };
}
