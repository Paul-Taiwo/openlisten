# Region packs

A pack is local YAML data in `packs/<code>/pack.yaml`. Nigeria (`ng`) ships first.
Set `REGION_PACKS=ng` to install it, or leave the setting blank for the global core.
Each project then turns on the installed packs it wants in the setup wizard's
Region step; a project uses only its own packs.
The worker calls `loadPacks(REGION_PACKS)` at startup and fails startup if an
active pack is invalid. Packs supply classifier labels/examples, onboarding
phrases/nicknames, watchlists, X language filters and spike settings; they never
execute code. Consumers receive the same `RegionPack` type from core.

## Fields and validation

All fields below are required; use empty arrays/maps for unused additions.
Unknown fields are rejected so typos do not silently change behavior.

| Field                 | Rules                                                                                                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | Lowercase letters/digits with optional hyphen-separated parts, maximum 64 characters; must match its folder. No paths.                                                                                                             |
| `name`                | Nonempty display name.                                                                                                                                                                                                             |
| `version`             | Semantic version, including optional prerelease/build metadata.                                                                                                                                                                    |
| `maintainers`         | At least one GitHub username.                                                                                                                                                                                                      |
| `languages`           | At least one lowercase two/three-letter ISO language code; `pcm` is supported.                                                                                                                                                     |
| `x_query.lang_filter` | `none` or a nonempty language-code array. Any active `none` disables X language filtering, preserving Pidgin and undetermined-language posts.                                                                                      |
| `labels`              | `{id, parent, description}[]`; IDs use lowercase snake case. Parent must be a core label. IDs must be unique, cannot shadow core labels, and cannot collide across active packs.                                                   |
| `classifier_examples` | `{text, label, sentiment}[]`. Label must be core or declared by this pack. Sentiment is positive, neutral, negative or angry.                                                                                                      |
| `complaint_phrases`   | Nonempty strings for onboarding suggestions.                                                                                                                                                                                       |
| `nicknames`           | `{brand, nickname}[]`, both nonempty.                                                                                                                                                                                              |
| `watchlists`          | Map of lowercase snake-case group names to `{brand, handle, source?}[]`, or a pack-local YAML filename containing that map. Handles omit `@` and contain 1–15 letters/digits/underscores. Optional `source` is an HTTPS reference. |
| `spike_alerts`        | Positive integer `window_minutes`, `min_mentions`, `baseline_days`; positive numeric `baseline_multiplier`, `surge_hours`; numeric `ceo_tag_weight` at least 1.                                                                    |

Core parents: `bug`, `feature_request`, `complaint`, `question`, `lead`, `praise`,
`competitor_mention`, `other`. Existing Nigeria labels and examples are in
[packs/ng/pack.yaml](../packs/ng/pack.yaml).

Watchlist filenames must be simple `.yaml`/`.yml` names inside the pack folder.
References such as `../watchlists.yaml`, absolute paths, and symlinks escaping
the pack's directory are rejected. `loadPacks(codes, dir?)` resolves a watchlist
file to a map before applying the canonical `regionPackSchema`. Consumers never
need to open references. The default directory is resolved from the module,
independent of the current working directory. Duplicate requested codes load once.

## Contributing

1. Create a new code directory and copy the complete structure of the Nigeria
   pack. Change metadata and data to describe the new region.
2. Use fake or paraphrased classifier examples; do not copy real users' posts.
   Examples are untrusted classifier data, never prompt instructions.
3. Add only verified watchlist handles. Founder/CEO entries need a reference from
   a company site or official post confirming the handle; do not invent them.
   Record that HTTPS reference as `source` when adding such entries.
4. Run `pnpm packs:validate`, `pnpm typecheck`, `pnpm lint` and `pnpm test`.
   Validation is offline and runs on every push/PR in CI. An error identifies the
   pack and field (for example `Region pack ng: labels.0.parent`).
5. Have a maintainer perform the paid handle check with their own X credentials.
   Successful existence lookup verifies availability, not brand ownership; the
   source evidence is still required. Keep verification dates in pack comments.

Nigeria's shipped watchlist has not been changed or re-verified by this task.

## Paid handle checks

The handle-check script is explicit, manual or scheduled maintenance. It is
**never invoked by normal tests, offline validation, or PR CI**. To run it, use
an existing project UUID whose X budget should pay for the check:

```sh
pnpm packs:check-handles --project <existing-project-uuid>
```

Export `DATABASE_URL` and `REDIS_URL` (and `ENCRYPTION_KEY`) in the environment
first. The script reads everything else from the project's workspace settings,
like any other paid work: the saved X bearer token, `X_PRICE_PER_USER_READ`,
`X_REQUEST_TIMEOUT_MS`, `BUDGET_WARNING_PERCENT` and the project's X cap, held
at the operator maximum. It refuses before any paid lookup when the project is
unknown, the settings import has not run, the workspace settings can't be used
or no X token is saved. The command scans all installed pack directories,
independent of REGION_PACKS.

Handles are deduplicated case-insensitively across packs, sent to the official
`GET /2/users/by` endpoint in batches of at most 100, and guarded individually by
`BudgetGuard.reserve(batchSize * configuredUserReadPrice)`. Successful readable
responses settle actual returned users; omitted/suspended usernames cause a
nonzero exit. An exhausted cap prevents the next request. Network/ambiguous or
malformed success responses settle the worst case; readable HTTP failures with
no users, or a policy refusal proven to have sent nothing, release the hold. Redirects are rejected and error messages omit API
bodies and credentials. Spend is recorded under `packs:check-handles` in that
project's X budget. Scheduled checks require the same BYO key and project budget;
never provide credentials to untrusted pull requests.

Tests use synthetic user responses and mocked fetch; this implementation work
makes no live paid calls.
