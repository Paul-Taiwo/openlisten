# Security policy

## Report a vulnerability

Please don't open a public issue for a security problem. Report it privately
on GitHub instead:

1. Open the repository's **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the problem, how to reproduce it and what it affects.

Only the maintainers can see the report. We'll reply there, keep you updated
while we fix it, and credit you when the fix is published unless you'd rather
stay anonymous.

Please give us a reasonable time to release a fix before you share details
publicly. Don't access, change or delete other people's data while you test,
and don't test against an instance you don't run yourself.

## Supported versions

Openlisten is pre-alpha. Only the latest commit on `main` gets security fixes.

## What counts

Anything that lets someone read or change data they shouldn't, act as another
user, bypass a spend cap, or reach the server or its network in a way the
settings don't allow. That includes the web app, the worker, the MCP server
and the hosted instance.

A bug that only affects your own instance and your own data, with no way for
someone else to trigger it, is better reported as a normal issue.
