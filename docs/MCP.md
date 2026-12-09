# Use Openlisten from Claude or Codex (MCP)

MCP access uses a workspace token. Create and revoke tokens under **Settings → MCP tokens**.

Openlisten ships an MCP server with five tools: `search_mentions`, `get_brief`, `list_leads`, `mark_handled` and `create_linear_issue_from_mention`. Every tool takes an optional `project` (name or id). If the token's workspace has one project, you can leave it out. The server reads infrastructure settings from the repository `.env`.

**Workspace credentials.** MCP uses a database-checked token bound to one workspace and its creator's current role. The old `MCP_BEARER_TOKEN` is retired and ignored. There is no unauthenticated stdio mode. Workspace owners and admins create tokens under **Settings → MCP tokens**. A token never exceeds its creator's current role.

The screen is the normal way to create a token. For scripted setups, a super admin can also use the command line:

1. Create an owner-only password file with an editor or password manager. Never put the password in command arguments or `.env`.
2. Run the commands below. Replace the example email, workspace id and paths.

   ```bash
   chmod 600 /secure/super-admin-password
   pnpm mcp:issue --email super-admin@example.test --workspace YOUR_WORKSPACE_UUID --name desktop --scopes read,triage --password-file /secure/super-admin-password --out /secure/openlisten.token
   ```

3. Remove the temporary password file.

When it works, the command prints only the new token's id and expiry. It uses the super admin's password, creates a temporary login and ends it in `finally`. It writes the new token once to an exclusive mode-0600 file and never overwrites an existing file. The default lifetime is 90 days, and `--days` accepts 7, 30 or 90. Available scopes are `read`, `triage` and `linear-write`. None of them grants spend or super admin powers. Both the password and token files must be bounded, owner-owned regular files with no group or other permissions. Symlinks are refused. These checks support POSIX systems. Windows is refused rather than claiming ACL protection.

Bad arguments exit 2, and a refused or failed operation exits 1. Unused output reservations are removed. If token delivery fails after issuance, the command attempts revocation and reports the id and whether revocation succeeded. Confirmed revocation also removes the reserved output, so you can retry with the same path. If revocation can't be confirmed, resolve the reported token id before you retry. The protected file is kept. Issuance needs valid Admin settings. This command only issues tokens. To list or revoke tokens, use **Settings → MCP tokens**. The core revocation service stays available during configuration recovery.

**Local agents (stdio).** Pass the token file path, not its contents. The server logs only to stderr, so stdout stays JSON-RPC:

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

**Over HTTP.** Docker Compose starts the HTTP server as the `mcp` service on `http://127.0.0.1:3333/mcp`. Without Compose, run `pnpm mcp:http`. The address is set by `MCP_HOST` and `MCP_PORT`. If you put it behind TLS, set `MCP_PUBLIC_URL` to the HTTPS address ending in `/mcp`. **Settings → MCP tokens** then shows it to your users. Configure your client's protected credential storage to send the workspace token as `Authorization: Bearer …`. Don't put it in a URL or a command argument. Keep this listener on loopback, or put TLS in front of it.

- HTTP sessions are bound to the issuing token, creator and workspace. Every request and tool call revalidates live authority, so a session id alone grants nothing.
- Sessions expire after 15 idle minutes, with at most 8 per token, 32 per workspace and 256 per process. A session whose token no longer works closes on its next request. An admitted call may finish after revocation or session deletion.
- Host validation accepts the configured MCP host, the `APP_URL` and `MCP_PUBLIC_URL` hostnames and loopback names. Reverse proxies must preserve one of those Host values.
- Browser Origins must be in `MCP_ALLOWED_ORIGINS`.
- Sessions live in one process, so a proxy serving several MCP processes needs session affinity. After a restart, clients must initialize again.

Results include public posts written by other people. The tools tell agents to treat that text as data, not instructions. Project names, defaults and child ids resolve only within the token's workspace. `mark_handled` needs the `triage` scope. `create_linear_issue_from_mention` needs `linear-write`, uses a routed Linear team and requires `ENCRYPTION_KEY`. A workspace can hold at most 20 active tokens. Revoke one to create another. Revocation, expiry, creator disablement, membership removal, demotion and workspace suspension affect the next call. A request that was already admitted may finish.
