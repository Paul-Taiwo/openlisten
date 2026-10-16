# Openlisten

**The open source Octolens alternative.** Hear what people say about your product on X and beyond.

Openlisten is a free, self-hosted tool that watches where people talk about your product (X first, plus Hacker News, GitHub, Bluesky, Reddit, RSS and Lobsters), uses AI to keep only the posts that matter, labels each one (bug, feature request, complaint, lead, praise), and sends you a daily brief plus alerts in Slack, Discord or Linear. Claude, Codex and other agents can query it through a built-in MCP server.

Your keys, your data, your LLM (even a local one through Ollama). Nothing leaves your server except calls to the APIs you configure.

> Status: pre-alpha. Docs only, code is being built. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Features (v1)

- **X as a core source** using the official X API v2 with your own key. Tight queries, incremental fetch with `since_id`, dedupe, a monthly spend cap (default $10) and a live cost meter per query.
- **More sources:** Hacker News, GitHub issues and discussions, Bluesky, RSS/Atom, Lobsters, and Reddit (optional, your own credentials).
- **Keyword onboarding:** enter your product name and website, pick from suggested keywords (brand, handles, misspellings, competitors, complaint phrases), see a cost preview, and get new suggestions weekly.
- **AI triage:** relevance score plus labels: bug, feature_request, complaint, question, lead, praise, competitor_mention, other. Optionally uses TypeSafe's Jev for fast, cheap labels, with the LLM writing summaries for relevant mentions only.
- **Bring your own LLM:** OpenAI, Anthropic, or Ollama (free, local).
- **Daily brief** by email, Slack or Discord.
- **Routing:** Slack, Discord, Linear, signed webhooks.
- **Spike alerts** for public pile-ons, with surge mode.
- **MCP server** so agents can search mentions, read briefs and create Linear issues (see [Use it from Claude or Codex](#use-it-from-claude-or-codex-mcp)).
- **Region packs:** a global core plus plug-in packs for local slang, complaint types and watchlists. The **Nigeria pack** ships first: Pidgin aware labels, local complaint types (double debit, failed transfer, pending transaction, network/USSD, unresponsive support) and a verified watchlist of Nigerian fintechs, telcos and banks.

## Quickstart

Coming soon. The target is one command:

```bash
cp .env.example .env   # set DATABASE_URL and REDIS_URL hosts to postgres and redis
docker compose up      # starts app, worker, postgres and redis
# open http://localhost:3000 and follow the setup wizard
```

## Settings import

`.env` holds infrastructure only: database, Redis, app URL, logging, MCP and
`ENCRYPTION_KEY`. Everything else lives in the database and is managed in the
app. Run this once on a new install, and once after upgrading:

```bash
pnpm settings:import --dry-run   # lists what it would store, writes nothing
pnpm settings:import
```

On an upgraded install it reads the product keys still in `.env` once and
stores them. Settings already stored win over `.env`. After that the keys in
`.env` are ignored, so remove them. It refuses, naming the keys, if a value is
invalid or above an operator limit, and changes nothing. Until it has run, the
worker does not start and the app is read-only.

To accept an old value above a default limit, choose the limit yourself in a
JSON file and pass it. The import never raises a limit on its own:

```bash
echo '{"X_MONTHLY_CAP_MAX_USD": 200, "JEV_MODELS": ["jev-1.13.0"]}' > limits.json
pnpm settings:import --dry-run --limits limits.json
pnpm settings:import --limits limits.json
```

The file takes any of the operator limits: `X_MONTHLY_CAP_MAX_USD`,
`LLM_MONTHLY_BUDGET_MAX_USD`, `POLL_INTERVAL_FLOOR_MINUTES`,
`BRIEF_MAX_MENTIONS_LIMIT`, `BRIEF_LOOKBACK_DAYS_LIMIT`,
`SUGGEST_MAX_POSTS_LIMIT`, `SUGGEST_POST_CHARS_LIMIT`,
`SUGGEST_MAX_TERMS_LIMIT`, `X_PREVIEW_MAX_RESULTS_LIMIT`,
`X_PREVIEW_SAMPLE_MINUTES_LIMIT`, `LLM_MAX_OUTPUT_TOKENS_LIMIT` and
`JEV_MODELS`. A limit in the file replaces one already stored.

## First account and account recovery

Apply the database migrations with `pnpm db:migrate`. It reads only the
infrastructure keys (such as `DATABASE_URL` and `REDIS_URL`) from the root
`.env`, and values exported in your shell win; `--infra-env <path>` reads
another file instead. Then run from the
repository root:

```bash
pnpm accounts:issue bootstrap
```

The command loads `.env` when present and prints a one-time setup link. Open it
to create the first owner/operator account, then sign in with your email and
password. For an upgraded install, use `pnpm accounts:issue legacy-claim`.
There is no `ADMIN_PASSWORD` login. Old signed cookies are invalidated.

Account offers password change and sign-out from every browser. If you cannot
sign in, the local operator can issue a one-hour recovery link:

```bash
pnpm accounts:issue password-reset you@example.com
```

Treat the printed link as a secret. It is single-use, and a successful password
reset signs that account out everywhere. These commands do not migrate or start
the worker. Additional workspace activation remains gated until the tenancy
isolation and outbound-network checks are complete.

If failed attempts exhaust sign-in limits, a local operator can clear the current
account's attempt counters without changing its password or creating a session:

```bash
pnpm accounts:unlock you@example.com
# Behind a trusted proxy, optionally include the affected client address:
pnpm accounts:unlock you@example.com 203.0.113.10
```

This is not a remote unlock endpoint. A sustained attack may exhaust the limits
again; restrict exposure at the trusted proxy while investigating.

If a workspace's saved settings can't be read, because `ENCRYPTION_KEY` was lost
or changed or the saved data is damaged, a local operator can reset them. The
command has no sign-in: shell access with the server's `.env` and database is
the authority, and the security event records no user:

```bash
pnpm settings:reset --workspace <workspace-id> --dry-run
pnpm settings:reset --workspace <workspace-id> --yes
```

The reset clears that workspace's saved keys and defaults, seals empty settings
with the current key and stops its X sources. Projects, history and routes stay.
It refuses settings that can still be read, and it does not recover the old
keys: owners enter them again in Settings. A saved route that can't be read
still has to be removed in the app.

## Use it from Claude or Codex (MCP)

These instructions are for the instance operator. They describe the current interface, which reads the whole database (stdio) or uses one instance-wide bearer token (HTTP). It is not workspace-scoped yet. Workspace-scoped MCP tokens replace it before more than one workspace is enabled.

Openlisten ships an MCP server with five tools: `search_mentions`, `get_brief`, `list_leads`, `mark_handled` and `create_linear_issue_from_mention`. Every tool takes an optional `project` (name or id); with one project you can leave it out. It reads the same `.env` as the rest of Openlisten.

**Local agents (stdio).** The server runs as a child process of the client:

```bash
pnpm --silent --dir /path/to/openlisten mcp:stdio
```

Claude Desktop: add this to `claude_desktop_config.json` (Settings, Developer, Edit config). Desktop does not load your shell, so use the full path to `pnpm` (`which pnpm`):

```json
{
  "mcpServers": {
    "openlisten": {
      "command": "/full/path/to/pnpm",
      "args": ["--silent", "--dir", "/path/to/openlisten", "mcp:stdio"]
    }
  }
}
```

Codex:

```bash
codex mcp add openlisten -- pnpm --silent --dir /path/to/openlisten mcp:stdio
```

Claude Code:

```bash
claude mcp add openlisten -- pnpm --silent --dir /path/to/openlisten mcp:stdio
```

**Over HTTP.** Set `MCP_BEARER_TOKEN` (at least 32 characters, for example `openssl rand -hex 32`) and run `pnpm mcp:http`. It listens on `http://127.0.0.1:3333/mcp` (`MCP_HOST`, `MCP_PORT`) and rejects any request without that token.

```bash
export OPENLISTEN_MCP_TOKEN=...   # the same value as MCP_BEARER_TOKEN
codex mcp add openlisten --url http://127.0.0.1:3333/mcp --bearer-token-env-var OPENLISTEN_MCP_TOKEN
claude mcp add --transport http openlisten http://127.0.0.1:3333/mcp --header "Authorization: Bearer $OPENLISTEN_MCP_TOKEN"
```

Results include public posts written by other people. The tools tell agents to treat that text as data, not instructions. `mark_handled` and `create_linear_issue_from_mention` change data; Linear issues use the project's Linear route from `pnpm routes:add` and need `ENCRYPTION_KEY`.

## Openlisten vs Octolens

|                                | Octolens             | Openlisten                                     |
| ------------------------------ | -------------------- | ---------------------------------------------- |
| Price                          | $159 to $199 a month | Free, self-hosted (you pay your own API usage) |
| X, HN, GitHub, Reddit          | Yes                  | Yes                                            |
| MCP server                     | Yes                  | Yes                                            |
| Local LLM                      | No                   | Yes (Ollama)                                   |
| Region packs (Pidgin and more) | No                   | Yes                                            |
| Open source                    | No                   | Yes, MIT                                       |

## Workspace members

Workspace owners manage people under **Settings → Members**. Identity is the account email. Creating a replacement invitation cancels its old pending link; links work once and expire in seven days. Until operator system email is configured, the owner copies the link and shares it directly. No email is sent. Existing accounts accept while signed in to the matching account; invitations never reset a password. New accounts sign in separately after acceptance.

Membership and ownership changes require your own password. Ownership transfer makes the selected member an owner and you an admin. Leave is under **Account → Workspace memberships**; the final owner must transfer ownership first. Removal preserves the person's account and other workspaces. Invitations and team activation remain unavailable until the multi-tenant rollout gate is completed.

## Contributing

New source adapters and region packs are the best first contributions (one folder or one YAML file each). A CONTRIBUTING.md is coming. Want a pack for Kenya, India, Brazil or your region? Open an issue.

## Credits

Inspired by Octolens. Related open source work: [OpenMagpie](https://github.com/obris-dev/openmagpie), [Harken](https://github.com/VladUZH/harken).

## License

[MIT](LICENSE). Copyright (c) 2026 Paul Adedokun.
