# First account and account recovery

Apply the database migrations with `pnpm db:migrate`. The worker also does
this when it starts.

When the web app or worker first starts on an install with no owner yet, it
writes a one-time setup code to its log, next to the message "Openlisten
setup". Open `/bootstrap`, enter the code, then choose your email and
password. That account becomes the workspace owner and the super admin. The
code expires 24 hours after it was issued. After that, restart for a new one.
Anyone who can read that log line can claim the install, so keep your logs
private.

Managed hosts can set `SETUP_SECRET` (32 random bytes in base64url) and
`SETUP_SECRET_VERSION` instead, so no code is logged. To replace the secret,
set a fresh one and a higher version. Once setup is done, these settings are
ignored and can be removed. `pnpm accounts:issue bootstrap` still prints a
setup link if you need one immediately. There is no `ADMIN_PASSWORD` login.

The Account page offers password change and sign-out from every browser. If you
forget your password, use "Forgot password?" on the sign-in page. When Admin →
System email is set up, Openlisten emails a one-hour reset link to the account.
The page gives the same reply whether or not the email has an account. Without
system email, a super admin opens Admin → Accounts, confirms their own password
and creates a one-time link to pass on. Admin → Accounts can also clear an
account's sign-in limit after too many wrong passwords.

If no super admin can sign in, set `RECOVERY_VERSION` to a higher whole number
and restart. The web or worker log then shows a one-time recovery code next to
"Openlisten recovery". Open `/recover` and enter the code with a super admin's
email and a new password. The code works once, for one hour. Raise the number
again for a new code. Removing it stops new codes but doesn't cancel one already
issued.

The person running the server can still issue a one-hour link from a terminal:

```bash
pnpm accounts:issue password-reset you@example.com
```

Treat the printed link as a secret. It is single-use, and a successful password
reset signs that account out everywhere and revokes the MCP tokens it created.
These commands do not migrate or start
the worker.

If failed attempts exhaust sign-in limits, the person running the server can
clear the current account's attempt counters without changing its password or
creating a session:

```bash
pnpm accounts:unlock you@example.com
# Behind a trusted proxy, optionally include the affected client address:
pnpm accounts:unlock you@example.com 203.0.113.10
```

Sign-in, password checks and reset requests keep working for an account with
no recent failures, even when the install-wide limit is reached. Sign-up and
the other account links stop at that limit for everyone.

Admin → Accounts clears one account's sign-in and password-check limits, plus
the install-wide limits. This command does the same and can also clear limits
for a client address. A sustained attack may
exhaust the limits again, so restrict exposure at the trusted proxy while you
investigate.

If a workspace's saved settings can't be read, because `ENCRYPTION_KEY` was lost
or changed or the saved data is damaged, the person running the server can
reset them. The command has no sign-in: shell access with the server's `.env`
and database is the authority, and the security event records no user:

```bash
pnpm settings:reset --workspace <workspace-id> --dry-run
pnpm settings:reset --workspace <workspace-id> --yes
```

The reset clears that workspace's saved keys and defaults, seals empty settings
with the current key and stops its X sources. Projects, history and
destinations stay. It refuses settings that can still be read, and it doesn't
recover the old keys: owners enter them again in Settings. You still have to
remove a saved destination that can't be read in the app.
