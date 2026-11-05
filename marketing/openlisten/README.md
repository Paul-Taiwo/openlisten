# Openlisten marketing site

A standalone, buildless marketing site. Serve `dist/` with any static server.
The product app, database and worker are independent and unchanged.

The listening desk uses invented people and posts. Filtering, conversation
reveal, sample actions and FAQ operate locally, with no APIs or analytics.
Motion includes illustration pointer response, restrained ambient animation,
scroll reveals and interactive state changes. Reduced motion and a visible
pause control are supported. Brand illustration and mark reuse Openlisten
assets. Local fonts and icon licenses are included in `dist/assets`.

Colors are copied from apps/web/app/tokens.css into dist/app-colors.css.
The main page uses light tokens; the ownership section uses dark tokens.
Keep the snapshot in sync when the app palette changes.

The inbox iframe bundles the production MentionRow, MentionDetail, Wordmark,
Icon, Switch and menu/dialog primitives from apps/web, with the production
Tailwind globals and tokens. Its shell and toolbar follow Sidebar, AppShell,
FeedToolbar and FeedBody. Demo callbacks only update in-memory sample data.
Run `node marketing/openlisten/build-inbox.mjs` from the parent Openlisten
checkout to refresh those component and CSS bundles. The committed dist
output is independently static-hostable; rebuilding needs the parent repo’s
installed workspace dependencies. No server action or database is imported.

On phone/tablet widths the embed reports its content height to its same-origin
parent, avoiding a nested list scrollbar. Phone details use a bounded viewport
with sticky Back, scroll containment and temporary parent scroll locking.
Closing restores the previous page position; desktop keeps its fixed preview.
