# Admin

## Workspace members

Workspace owners manage people under **Settings → Members**. Identity is the account email. Creating a replacement invitation cancels its old pending link. Links work once and expire in seven days. The owner copies the invitation link and shares it directly, because Openlisten doesn't email invitations. A person with an existing account accepts while signed in to the matching account. Anyone else gets an email at the invited address after accepting, and joins once they open that link and choose a password. This needs System email; without it, the invitation page asks them to have the admin set up email. Invitations never set or reset a password.

Membership and ownership changes require your own password. Ownership transfer makes the selected member an owner and you an admin. To leave a workspace, go to **Account → Workspace memberships**. The final owner must transfer ownership first. Removing a person keeps their account and their other workspaces.

## Connect Slack, Discord or Linear

The super admin registers one OAuth app per provider under **Admin → Connected apps**, using the callback address shown there. Managers can then use **Connect** on **Settings → Destinations**. You can still set up any destination manually instead.

- **HTTPS.** Slack and Discord need `APP_URL` on HTTPS. Use your own domain or a tunnel you choose, and register its exact callback. Linear also accepts `http://localhost:<port>` for local use.
- **Logs.** The callback address carries a one-time code in its query string. Openlisten keeps it out of its own request log. Configure any reverse proxy, load balancer or hosting access log in front of Openlisten to drop or redact the query string on `/api/destinations/oauth/`.
- **Disconnecting.** Openlisten removes the destination locally and queues deletion of the Discord webhook it created. Check Cleanup for the result. Remove Slack webhooks and Linear access in Slack or Linear. **Settings → Destinations → Cleanup** lists what's left.
