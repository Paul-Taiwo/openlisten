# Openlisten

**The open source Octolens alternative.** Hear what people say about your product on X and beyond.

Openlisten is a free, self-hosted tool that watches where people talk about your product (X first, plus Hacker News, GitHub, Bluesky, Reddit, RSS and Lobsters), uses AI to keep only the posts that matter, labels each one (bug, feature request, complaint, lead, praise), and sends you a daily brief plus alerts in Slack, Discord or Linear. Claude, Codex and other agents can query it through a built-in MCP server.

Your keys, your data, your LLM (even a local one through Ollama). Nothing leaves your server except calls to the APIs you configure.

> Status: pre-alpha, under active development. See [docs/ROADMAP.md](docs/ROADMAP.md).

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

## Quickstart

You need Docker with Compose.

```bash
cp .env.example .env   # then set ENCRYPTION_KEY: openssl rand -base64 32
docker compose up --build
```

Compose builds one image, applies the database migrations, then starts the app, the worker, Postgres and Redis. Either the app or the worker writes the one-time setup code, so check both logs:

```bash
docker compose logs app worker | grep setupCode
```

Open `http://localhost:3000/bootstrap` and paste only the code itself, the value after `"setupCode":`, not the whole log line. If you set `SETUP_SECRET` instead, no code is logged; use your secret. Add your keys in the app afterwards.

Compose points the app and worker at its own `postgres` and `redis` services, so `DATABASE_URL` and `REDIS_URL` in `.env` only apply outside Docker. `APP_URL` is the address people open in a browser, so keep it on the host port. If a host port is taken, set `APP_PORT`, `POSTGRES_PORT` or `REDIS_PORT` in `.env`.

To use an env file other than `.env`, pass it twice: once for the containers and once for Compose's own port settings.

```bash
OPENLISTEN_ENV_FILE=/path/to/openlisten.env docker compose --env-file /path/to/openlisten.env up --build
```

## Production database

For production, you can run Postgres and Redis as managed services. Check that
your plan includes backups, restores and patching, then confirm they work. Use
the external Compose file, which starts only the migrations, the app and the
worker:

```bash
docker compose -f docker-compose.external.yml up --build
```

Set both URLs in `.env`. Compose refuses to start if either is missing, and
never falls back to a local database:

```bash
DATABASE_URL=postgres://openlisten:PASSWORD@db.example.com:5432/openlisten?sslmode=verify-full
REDIS_URL=rediss://:PASSWORD@cache.example.com:6380
```

Percent-encode special characters in passwords, for example `@` as `%40`.

**TLS.** Use `sslmode=verify-full` for Postgres and `rediss://` for Redis. Both
check the server certificate and its host name. Openlisten refuses
`sslmode=require`, `prefer` and `allow`, because they encrypt without checking
the certificate. If your provider signs certificates with its own CA, such as
Amazon RDS, download its CA bundle and set `OPENLISTEN_CA_FILE` to that file's
path. Compose mounts it read-only and Node trusts it from startup.

**What your providers need to support:**

- Postgres 16, with a direct or session connection. Transaction-mode poolers
  are not tested. The user needs rights to create tables, because migrations
  run on every start. Allow enough connections for the migrations, the app and
  the worker.
- Redis 7 or a Redis 7 compatible service over TCP, with blocking commands, Lua
  scripts and pub/sub. Set the eviction policy to `noeviction`, because evicted
  keys lose queued work. REST-only APIs and cluster or sentinel modes are not
  supported.
- One Redis instance, or one Redis database number, per Openlisten install.
  `QUEUE_PREFIX` separates queues but not every key, so two installs must not
  share one.

**Moving an existing install.** Switching Compose files never copies or
deletes data, and never moves it between databases. Migrations still run
against whichever database you point at. To move a bundled install to managed services, back up Postgres
with `pg_dump` and restore it with `pg_restore`, both from the same major
version as the server. Keep the same `ENCRYPTION_KEY`, or saved keys and routes
can no longer be read.

## Screenshots

These use the built-in sample project, so every post and name is invented.

![Mentions feed with a pile-on banner, labelled X posts about a double debit, and one mention open with its AI summary](docs/images/mentions-feed.png)

![Daily brief for 30 October with an AI summary, a pile-on note and three things to act on](docs/images/daily-brief.png)

![Budget page with X and LLM spend against their monthly caps and X cost by query](docs/images/budget.png)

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

## Run it locally

Start Postgres and Redis with `docker compose up -d postgres redis`. Then run
`pnpm dev` for the web app and, in a second terminal, `pnpm worker:dev` for the
worker. `pnpm dev` starts only the web app, so nothing polls or spends until you
start the worker.

Every local command reads the infrastructure keys, such as `DATABASE_URL` and
`REDIS_URL`, from the root `.env`. That includes `pnpm dev`, `pnpm worker:dev`,
`pnpm db:migrate`, `pnpm db:seed` and the account, settings, route and MCP
scripts, run from the repository root or their package folder. Values exported
in your shell win, even blank ones. `--infra-env <path>` reads another file; a
relative path is read from the folder you typed the command in.

The file supplies infrastructure only. `SETUP_SECRET`, `SETUP_SECRET_VERSION`
and `RECOVERY_VERSION` are not read from it: export them in your shell or set
them in your deployment.

`pnpm dev` serves the app where `APP_URL` points, which must be plain `http` on
`localhost`, `127.0.0.1` or `[::1]` with a port, such as
`http://localhost:3000`. It refuses anything else. HTTPS and custom domains are
for deployed installs, not `pnpm dev`.

Next.js usage telemetry is off. `pnpm dev`, the web `build` and `start` scripts,
the Docker image and Compose all set `NEXT_TELEMETRY_DISABLED=1`, so a value in
your environment cannot turn it back on through those commands. When you stop
`pnpm dev`, it waits until every process in the Next.js process group it
started has exited.

## Try it without keys

After you create the first account, the empty Mentions page offers **Try sample data**. It adds one invented project, "Zuripay (sample)", with a Nigerian fintech pile-on of double-charge complaints, briefs and budget history. The pile-on banner stays up for three hours after you load the sample, so you can see it; a real one stays up for the surge hours setting. The sample project sends no real requests: its sources stay off, and no background job, MCP tool or paid action runs for it. Your own keys and settings are untouched, and they still apply to your other projects.

## First account and account recovery

Apply the database migrations with `pnpm db:migrate` (the worker also does
this when it starts).

When the web app or worker first starts on an install with no owner yet, it
writes a one-time setup code to its log, next to the message "Openlisten
setup". Open `/bootstrap`, enter the code, then choose your email and
password. That account becomes the workspace owner and the super admin. The
code expires 24 hours after it was issued; restart after that for a new one.
Anyone who can read that log line can claim the install, so keep your logs
private.

Managed hosts can set `SETUP_SECRET` (32 random bytes in base64url) and
`SETUP_SECRET_VERSION` instead, so no code is logged. To replace the secret,
set a fresh one and a higher version. Once setup is done, these settings are
ignored and can be removed. `pnpm accounts:issue bootstrap` still prints a
setup link if you need one immediately. There is no `ADMIN_PASSWORD` login.

Account offers password change and sign-out from every browser. If you forget
your password, use "Forgot password?" on the sign-in page. When Admin → System
email is set up, a one-hour reset link is emailed to the account; the page gives
the same reply whether or not the email has an account. Without system email, a
super admin opens Admin → Accounts, confirms their own password and creates a
one-time link to pass on. Admin → Accounts can also clear an account's sign-in
limit after too many wrong passwords.

If no super admin can sign in, set `RECOVERY_VERSION` to a higher whole number
and restart. The web or worker log then shows a one-time recovery code next to
"Openlisten recovery"; open `/recover`, enter it with a super admin's email and a
new password. The code works once, for one hour. Raise the number again for a new
code; removing it stops new codes but doesn't cancel one already issued.

The person running the server can still issue a one-hour link from a terminal:

```bash
pnpm accounts:issue password-reset you@example.com
```

Treat the printed link as a secret. It is single-use, and a successful password
reset signs that account out everywhere. These commands do not migrate or start
the worker.

If failed attempts exhaust sign-in limits, the person running the server can clear the current
account's attempt counters without changing its password or creating a session:

```bash
pnpm accounts:unlock you@example.com
# Behind a trusted proxy, optionally include the affected client address:
pnpm accounts:unlock you@example.com 203.0.113.10
```

Admin → Accounts clears only one account's sign-in and password-check limits;
this command can also clear limits for a client address. A sustained attack may
exhaust the limits again; restrict exposure at the trusted proxy while
investigating.

If a workspace's saved settings can't be read, because `ENCRYPTION_KEY` was lost
or changed or the saved data is damaged, the person running the server can reset them. The
command has no sign-in: shell access with the server's `.env` and database is
the authority, and the security event records no user:

```bash
pnpm settings:reset --workspace <workspace-id> --dry-run
pnpm settings:reset --workspace <workspace-id> --yes
```

The reset clears that workspace's saved keys and defaults, seals empty settings
with the current key and stops its X sources. Projects, history and destinations stay.
It refuses settings that can still be read, and it does not recover the old
keys: owners enter them again in Settings. A saved destination that can't be read
still has to be removed in the app.

## Use it from Claude or Codex (MCP)

MCP access uses a workspace token. Create and revoke tokens under **Settings → MCP tokens**.

Openlisten ships an MCP server with five tools: `search_mentions`, `get_brief`, `list_leads`, `mark_handled` and `create_linear_issue_from_mention`. Every tool takes an optional `project` (name or id); with one project in the token workspace you can leave it out. It reads infrastructure settings from the repository `.env`.

**Workspace credentials.** MCP uses a database-checked token bound to one workspace and its creator's current role. The old `MCP_BEARER_TOKEN` is retired and ignored. There is no unauthenticated stdio mode. Workspace owners and admins create tokens under **Settings → MCP tokens**. A token never exceeds its creator's current role.

The screen is the normal way to create a token. For scripted setups, a super admin can also use the command line: create an owner-only password file using an editor or password manager, then run the command below. Never put the password in command arguments or `.env`. Replace the example email, workspace id and paths:

```bash
chmod 600 /secure/super-admin-password
pnpm mcp:issue --email super-admin@example.test --workspace YOUR_WORKSPACE_UUID --name desktop --scopes read,triage --password-file /secure/super-admin-password --out /secure/openlisten.token
```

The command uses the super admin's password, creates a temporary login and ends it in `finally`. It writes the new token once to an exclusive mode-0600 file, and prints only its id and expiry. It never overwrites an existing file. The default lifetime is 90 days; `--days` accepts 7, 30 or 90. Available scopes are `read`, `triage` and `linear-write`; none grants spend or super admin powers. Remove the temporary password file after use. Both password and token files must be bounded, owner-owned regular files with no group/other permissions; symlinks are refused. These checks support POSIX systems; Windows is refused rather than claiming ACL protection.

Bad arguments exit 2; a refused or failed operation exits 1. Unused output reservations are removed. If token delivery fails after issuance, the command attempts revocation and reports the id and whether revocation succeeded. Confirmed revocation also removes the reserved output so the same path can be retried. If revocation cannot be confirmed, resolve the reported token id before retrying; the protected file is retained. Issuance needs healthy imported Admin settings. This command only issues tokens; the token management screen is subsequent M7 work. The core revocation service remains available during configuration recovery.

**Local agents (stdio).** Pass the token file path, not its contents. The server logs only to stderr; stdout stays JSON-RPC:

```bash
pnpm --silent --dir /path/to/openlisten mcp:stdio --token-file /secure/openlisten.token
```

For a desktop MCP client, use its stdio configuration with full paths. For example:

```json
{
  "mcpServers": {
    "openlisten": {
      "command": "/full/path/to/pnpm",
      "args": [
        "--silent",
        "--dir",
        "/path/to/openlisten",
        "mcp:stdio",
        "--token-file",
        "/secure/openlisten.token"
      ]
    }
  }
}
```

The MCP commands and `mcp:issue` read infrastructure settings from the repository's `.env`, resolved from their entry point. Exported values win. `--infra-env /path/to/file` selects another infrastructure file; product credentials remain in workspace settings.

**Over HTTP.** Run `pnpm mcp:http`. It listens on `http://127.0.0.1:3333/mcp` (`MCP_HOST`, `MCP_PORT`). Configure your client's protected credential storage to send the workspace token as `Authorization: Bearer …`. Do not put it in a URL or a command argument. Keep this listener on loopback, or put TLS in front of it. HTTP sessions are bound to the issuing token, creator and workspace. Every request and tool call revalidates live authority; a session id alone grants nothing. Sessions expire after 15 idle minutes, with at most 8 per token and 256 per process. An admitted call may finish after revocation or session deletion. Host validation accepts the configured MCP host, the `APP_URL` hostname and loopback names; reverse proxies must preserve one of those Host values. Browser Origins must be in `MCP_ALLOWED_ORIGINS`. Sessions live in one process, so a proxy serving several MCP processes needs session affinity; a restart requires a fresh initialization.

Results include public posts written by other people. The tools tell agents to treat that text as data, not instructions. Project names, defaults and child ids resolve only within the token workspace. `mark_handled` needs `triage`; `create_linear_issue_from_mention` needs `linear-write`, uses a routed Linear team and requires `ENCRYPTION_KEY`. Revocation, expiry, creator disablement, membership removal, demotion and workspace suspension affect the next call. An already admitted request may finish.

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

Workspace owners manage people under **Settings → Members**. Identity is the account email. Creating a replacement invitation cancels its old pending link; links work once and expire in seven days. The owner copies the invitation link and shares it directly. Openlisten does not email invitations. Existing accounts accept while signed in to the matching account; invitations never reset a password. New accounts sign in separately after acceptance.

Membership and ownership changes require your own password. Ownership transfer makes the selected member an owner and you an admin. Leave is under **Account → Workspace memberships**; the final owner must transfer ownership first. Removal preserves the person's account and other workspaces.

## Connect Slack, Discord or Linear

The super admin registers one OAuth app per provider under **Admin → Connected apps**, using the callback address shown there. Then managers can use **Connect** on **Settings → Destinations**. You can still set up any destination manually instead.

- **HTTPS.** Slack and Discord need `APP_URL` on HTTPS. Use your own domain or a tunnel you choose, and register its exact callback. Linear also accepts `http://localhost:<port>` for local use.
- **Logs.** The callback address carries a one-time code in its query string. Openlisten keeps it out of its own request log. Configure any reverse proxy, load balancer or hosting access log in front of Openlisten to drop or redact the query string on `/api/destinations/oauth/`.
- **Disconnecting.** Openlisten removes the destination locally and queues deletion of the Discord webhook it created; check Cleanup for the result. Slack webhooks and Linear access must be removed in Slack or Linear. **Settings → Destinations → Cleanup** lists what's left.

## Contributing

New sources and region packs are the best first contributions. A source is an adapter folder plus a few registration steps; a region pack is one YAML file. [CONTRIBUTING.md](CONTRIBUTING.md) walks through both and lists good first issues.

## Credits

Inspired by Octolens. Related open source work: [OpenMagpie](https://github.com/obris-dev/openmagpie), [Harken](https://github.com/VladUZH/harken).

## License

[MIT](LICENSE). Copyright (c) 2026 Paul Adedokun.
