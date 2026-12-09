# Openlisten

**Open-source, self-hosted brand and keyword mention monitoring.** Watches X and other sources, uses AI triage to keep only the posts that matter, and has a built-in MCP server for coding agents.

[![CI](https://github.com/Paul-Taiwo/openlisten/actions/workflows/ci.yml/badge.svg)](https://github.com/Paul-Taiwo/openlisten/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[![Demo of Openlisten with invented Fernwick sample data: a buyer asks on X if Fernwick has an API, then the mentions feed, AI triage and labels, daily brief, Slack, Discord and Linear alerts, a coding agent querying over MCP, spend caps and Docker Compose self-hosting](docs/assets/openlisten-demo.gif)](docs/assets/openlisten-demo.mp4)

Openlisten is a free, self-hosted tool that watches where people talk about your product: X first, plus Hacker News, GitHub, Bluesky, Reddit, RSS and Lobsters. It uses AI to keep only the posts that matter and labels each one (bug, feature request, complaint, lead, praise). It sends you a daily brief plus alerts in Slack, Discord or Linear. Claude, Codex and other agents can query it through a built-in MCP (Model Context Protocol) server.

Your keys, your data, your LLM, even a local one through Ollama. Nothing leaves your server except calls to the APIs you configure.

> Status: v1 is complete. Nobody has run it but me, so expect rough edges in setups unlike mine. See [Roadmap](#roadmap).

## Screenshots

These use the built-in sample project, so every post and name is invented.

![Mentions feed with a pile-on banner, labelled X posts about a double debit, and one mention open with its AI summary](docs/images/mentions-feed.png)

![Daily brief for 30 October with an AI summary, a pile-on note and three things to act on](docs/images/daily-brief.png)

![Budget page with X and LLM spend against their monthly caps and X cost by query](docs/images/budget.png)

## Features (v1)

- **X as a core source** using the official X API v2 with your own key. Tight queries, incremental fetch with `since_id`, dedupe, a monthly spend cap (default $10) and a live cost meter per query.
- **More sources:** Hacker News, GitHub issues and discussions, Bluesky, RSS/Atom, Lobsters, and Reddit (optional, your own credentials).
- **Keyword onboarding:** enter your product name and website, pick from suggested keywords (brand, handles, misspellings, competitors, complaint phrases), see a cost preview, and get new suggestions weekly.
- **AI triage:** relevance score plus labels: bug, feature_request, complaint, question, lead, praise, competitor_mention, other. Optionally uses TypeSafe's Jev for fast, cheap labels, with the LLM writing summaries for relevant mentions only.
- **Bring your own LLM:** OpenAI, Anthropic, or Ollama (free, local).
- **Daily brief** by email, Slack or Discord.
- **Destinations:** Slack, Discord, Linear, signed webhooks.
- **Spike alerts** for public pile-ons, with surge mode.
- **MCP server** so agents can search mentions, read briefs and create Linear issues (see [Use it from Claude or Codex](#use-it-from-claude-or-codex-mcp)).
- **Region packs:** a global core plus plug-in packs for local slang, complaint types and watchlists. The **Nigeria pack** ships first: Pidgin aware labels, local complaint types (double debit, failed transfer, pending transaction, network/USSD, unresponsive support) and a verified watchlist of Nigerian fintechs, telcos and banks.

## Sources

| Source         | Access                                      | Cost                        | v1                  |
| -------------- | ------------------------------------------- | --------------------------- | ------------------- |
| X              | Official API v2 recent search, your own key | Pay per use, under your cap | Core, on by default |
| Hacker News    | Algolia API, no key                         | Free                        | Yes, default        |
| GitHub         | Issues and discussions, your own token      | Free                        | Yes                 |
| Bluesky        | AT Protocol search, app password            | Free                        | Yes                 |
| RSS/Atom       | Any feed                                    | Free                        | Yes                 |
| Lobsters       | Public JSON                                 | Free                        | Yes                 |
| Reddit         | Official API, your own OAuth app            | Free for personal use       | Yes, optional       |
| Dev.to         | Forem API                                   | Free                        | v1.1                |
| Stack Overflow | Stack Exchange API, free app key            | Free, daily quota           | v1.1                |
| Mastodon       | Per-instance search                         | Free                        | v1.1                |

Details, limits and terms are in [docs/SOURCES.md](docs/SOURCES.md).

## Quickstart

Before you begin, install Docker with Compose.

1. Copy the example environment file:

   ```bash
   cp .env.example .env
   ```

2. In `.env`, set `ENCRYPTION_KEY` to the output of this command:

   ```bash
   openssl rand -base64 32
   ```

3. Build and start Openlisten:

   ```bash
   docker compose up --build
   ```

   Compose builds one image, applies the database migrations, then starts the app, the worker, Postgres and Redis.

4. Find the one-time setup code. Either the app or the worker writes it, so check both logs:

   ```bash
   docker compose logs app worker | grep setupCode
   ```

5. Open `http://localhost:3000/bootstrap` and paste only the code itself: the value after `"setupCode":`, not the whole log line. If you set `SETUP_SECRET` instead, no code is logged, so use your secret.

6. Add your keys in the app.

Compose points the app and worker at its own `postgres` and `redis` services, so the default `docker-compose.yml` ignores `DATABASE_URL` and `REDIS_URL` in `.env`. Local commands and `docker-compose.external.yml` use them. `APP_URL` is the address people open in a browser, so keep it on the host port. If a host port is taken, set `APP_PORT`, `POSTGRES_PORT` or `REDIS_PORT` in `.env`.

To use an env file other than `.env`, pass it twice: once for the containers and once for Compose's own port settings.

```bash
OPENLISTEN_ENV_FILE=/path/to/openlisten.env docker compose --env-file /path/to/openlisten.env up --build
```

## Try it without keys

After you create the first account, the empty Mentions page offers **Try sample data**. It adds one invented project, "Zuripay (sample)", with a Nigerian fintech pile-on of double-charge complaints, briefs and budget history. The pile-on banner stays up for three hours after you load the sample, so you can see it. A real one stays up for the surge hours setting. The sample project sends no real requests: its sources stay off, and no background job, MCP tool or paid action runs for it. Your own keys and settings are untouched, and they still apply to your other projects.

## Use it from Claude or Codex (MCP)

Openlisten ships an MCP (Model Context Protocol) server, so a coding agent can
read your mentions and act on them. An agent can search mentions, read a
thread, mark one handled, and open a Linear issue from a mention. Access uses a
workspace token you create under **Settings → MCP tokens**.

Setup, scopes and the full tool list are in [docs/MCP.md](docs/MCP.md).

## Documentation

| Guide                                | What it covers                                       |
| ------------------------------------ | ---------------------------------------------------- |
| [Deploying](docs/DEPLOY.md)          | Managed Postgres and Redis, backups, trusted proxy   |
| [Developing](docs/DEVELOPMENT.md)    | Running the apps outside Docker                      |
| [Accounts](docs/ACCOUNTS.md)         | First account, recovery and sign-in limits           |
| [MCP](docs/MCP.md)                   | Using Openlisten from Claude, Codex and other agents |
| [Admin](docs/ADMIN.md)               | Workspace members, Slack, Discord and Linear         |
| [Sources](docs/SOURCES.md)           | Every source, its access, cost and limits            |
| [Architecture](docs/ARCHITECTURE.md) | How a mention reaches a destination                  |

## Roadmap

Planned after v1:

- An action layer. Send a mention to a destination from the feed, and open a GitHub issue from a mention.
- Reconnect a Slack, Discord or Linear destination in place, without disconnecting it first.
- Source adapters for Dev.to, Stack Overflow and Mastodon, then YouTube.
- Full-archive X backfill, with a cost estimate first.
- Postgres row-level security as an extra layer of tenant isolation.

## Contributing

New sources and region packs are the best first contributions. A source is an adapter folder plus a few registration steps. A region pack is one YAML file. [CONTRIBUTING.md](CONTRIBUTING.md) walks through both and lists good first issues.

## Credits

Related open source work: [OpenMagpie](https://github.com/obris-dev/openmagpie), [Harken](https://github.com/VladUZH/harken).

## License

[MIT](LICENSE). Copyright (c) 2026 Paul Adedokun.
